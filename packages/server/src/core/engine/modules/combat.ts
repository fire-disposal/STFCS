/**
 * 战斗模块
 *
 * 纯计算层：接受 EngineContext，返回 EngineResult（更新指令列表）。
 * 支持多武器多目标分配（allocations），与 handlers.ts 的 attack handler 对齐。
 *
 * 基于 @vt/data GameRoomState（Record-based）
 * 
 * 数值约定：所有终端数值四舍五入为整数
 */

import type { EngineContext, EngineResult, TokenRuntimeUpdate } from "../context.js";
import { createEngineEvent } from "../context.js";
import { calculateWeaponAttack } from "../rules/weapon.js";
import { calculateDamage, calculateEmpDamage } from "../rules/damage.js";
import { calculateModifiedValue } from "./modifier.js";
import { validateAttackAllocations } from "../rules/targeting.js";
import { angleBetween, distanceBetween, getMountWorldPosition, mountOffsetToScreen } from "@vt/data";
import type { CombatToken, WeaponRuntime } from "@vt/data";

interface WeaponAllocation {
  mountId: string;
  targets: { targetId: string; shotCount: number; quadrant?: number }[];
}

/**
 * 每发开火前的射界/射程复核：客户端只提供射界内的目标，但请求可直接构造，
 * 引擎必须自行拒绝越界射击（使用与目标计算一致的挂载点与射界定义）。
 */
function canWeaponReach(
  attacker: CombatToken,
  mount: NonNullable<CombatToken["spec"]["mounts"]>[number],
  weaponSpec: { range: number; minRange?: number | undefined },
  mountWorldPos: { x: number; y: number },
  targetPos: { x: number; y: number }
): boolean {
  const dist = distanceBetween(mountWorldPos, targetPos);
  const effectiveRange = weaponSpec.range * (attacker.spec.rangeModifier || 1.0);
  if (dist < (weaponSpec.minRange || 0) || dist > effectiveRange) return false;

  if (mount.arc >= 360) return true;
  const targetAngle = angleBetween(mountWorldPos, targetPos);
  const weaponFacing = (attacker.runtime?.heading || 0) + (mount.facing || 0);
  const relative = ((targetAngle - weaponFacing + 540) % 360) - 180;
  return Math.abs(relative) <= mount.arc / 2;
}

/** 解析客户端 allocations 负载（shots / shotCount 两种字段名都接受） */
function parseAllocations(raw: unknown): WeaponAllocation[] {
  const rawAllocations = raw as Array<Record<string, unknown>> | undefined;
  return (rawAllocations ?? []).map((alloc) => {
    const rawTargets = alloc["targets"] as Array<Record<string, unknown>> | undefined;
    return {
      mountId: alloc["mountId"] as string,
      targets: (rawTargets ?? []).map((t) => {
        const entry: { targetId: string; shotCount: number; quadrant?: number } = {
          targetId: t["targetId"] as string,
          shotCount: (t["shotCount"] ?? t["shots"] ?? 1) as number,
        };
        const q = t["quadrant"];
        if (q !== undefined) entry.quadrant = q as number;
        return entry;
      }),
    };
  });
}

/**
 * 计算过载并生成相应的更新指令
 * applyCombat 和 applyDeviation 共用
 */
function resolveOverload(
  ship: CombatToken,
  attackerSpec: CombatToken["spec"],
  attackerRuntime: CombatToken["runtime"],
  fluxSoftAfterFire: number,
  updatedWeapons: WeaponRuntime[],
  events: ReturnType<typeof createEngineEvent>[]
): Record<string, unknown> {
  const newAttackerFluxSoft = Math.round(fluxSoftAfterFire);
  const newAttackerTotalFlux = newAttackerFluxSoft + Math.round(attackerRuntime.fluxHard ?? 0);
  const attackerCapacity = Math.round(attackerSpec.fluxCapacity ?? 0);
  const attackerOverloaded = newAttackerTotalFlux >= attackerCapacity && !attackerRuntime.overloaded;

  const attackerUpdates: Record<string, unknown> = {
    fluxSoft: newAttackerFluxSoft,
    weapons: updatedWeapons,
  };

  if (attackerOverloaded) {
    attackerUpdates["overloaded"] = true;
    attackerUpdates["overloadTime"] = 1;
    if (attackerRuntime.shield) {
      attackerUpdates["shield"] = { active: false, direction: attackerRuntime.shield.direction ?? 0 };
    }
    attackerUpdates["weapons"] = updatedWeapons.map((w: any) => ({
      ...w,
      state: w.state === "READY" || w.state === "COOLDOWN" ? "DISABLED" : w.state,
    }));

    events.push(createEngineEvent("overload", ship.$id, {
      tokenId: ship.$id,
      tokenName: ship.metadata?.name ?? ship.$id,
      totalFlux: newAttackerTotalFlux,
      fluxCapacity: attackerCapacity,
      reason: "weapon_fire",
    }));
  }

  return attackerUpdates;
}

export function applyCombat(context: EngineContext): EngineResult {
  const { state, ship } = context;
  const payload = context.payload as Record<string, unknown>;

  if (!ship) return { runtimeUpdates: [], events: [], error: { code: "TOKEN_NOT_FOUND", message: "舰船不存在" } };

  const runtimeUpdates: TokenRuntimeUpdate[] = [];
  const events: ReturnType<typeof createEngineEvent>[] = [];

  const allocations = parseAllocations(payload["allocations"]);
  if (allocations.length === 0) return { runtimeUpdates, events };

  if (ship.runtime?.destroyed) {
    return { runtimeUpdates, events, error: { code: "ATTACK_INVALID", message: "舰船已摧毁，无法行动" } };
  }
  if (ship.runtime?.hasFired) {
    return { runtimeUpdates, events, error: { code: "ATTACK_INVALID", message: "本回合已开火" } };
  }

  const validation = validateAttackAllocations(ship, allocations);
  if (!validation.valid) {
    return {
      runtimeUpdates: [],
      events: [],
      error: { code: "ATTACK_INVALID", message: validation.errors.join("; ") },
    };
  }

  const attackerSpec = ship.spec;
  const attackerRuntime = ship.runtime;
  const attackerPos = attackerRuntime.position ?? { x: 0, y: 0 };
  let totalFluxCost = 0;
  const updatedWeapons = attackerRuntime.weapons ? [...attackerRuntime.weapons] : [];

  // 同一目标在一次开火中会被多发命中：逐发按已累计状态结算，
  // 而不是每发都拿开火前的旧状态重算（否则后一发会覆盖前一发的战果）。
  const targetStates = new Map<string, CombatToken["runtime"]>();

  for (const alloc of allocations) {
    const mount = attackerSpec.mounts?.find((m) => m.id === alloc.mountId);
    const weaponIdx = updatedWeapons.findIndex((w) => w.mountId === alloc.mountId);
    if (weaponIdx === -1 || !mount) continue;
    const weaponRuntime = updatedWeapons[weaponIdx];
    if (!weaponRuntime) continue;
    const weaponSpec = mount.weapon?.spec;
    if (!weaponSpec) continue;

    let lastHitTargetPos = attackerPos;
    const mountWorldPos = getMountWorldPosition(attackerPos, attackerRuntime.heading || 0, mountOffsetToScreen(mount.position || { x: 0, y: 0 }));

    for (const target of alloc.targets) {
      const targetToken = state.tokens[target.targetId];
      if (!targetToken) continue;
      if (!targetToken.runtime || targetStates.get(target.targetId)?.destroyed) continue;
      const targetPos = targetToken.runtime.position ?? { x: 0, y: 0 };
      if (!canWeaponReach(ship, mount, weaponSpec, mountWorldPos, targetPos)) continue;

      // 分配到该目标的射击数（validateAttackAllocations 已约束总和 ≤ burstCount）
      const projectilesPerShot = weaponSpec.projectilesPerShot || 1;
      const volleys = Math.max(0, Math.floor(target.shotCount));

      for (let volley = 0; volley < volleys; volley++) {
        const targetRuntime = targetStates.get(target.targetId) ?? targetToken.runtime;
        if (targetRuntime.destroyed) break;

        const attackResult = calculateWeaponAttack(
          weaponSpec,
          weaponRuntime,
          attackerSpec,
          attackerRuntime,
          targetToken.spec,
          targetRuntime,
          attackerPos,
          targetPos,
          target.quadrant
        );

        totalFluxCost += projectilesPerShot * (weaponSpec.fluxCostPerShot ?? 0);

        if (!attackResult.hit) continue;

        lastHitTargetPos = targetPos;

        const attackerDamageDealt = calculateModifiedValue(1.0, attackerRuntime, "damageDealt");
        const targetDamageTaken = calculateModifiedValue(1.0, targetRuntime, "damageTaken");
        const finalDamage = Math.round(attackResult.damage * attackerDamageDealt * targetDamageTaken);
        const finalEmpDamage = Math.round(attackResult.empDamage * attackerDamageDealt * targetDamageTaken);

        const damageResult = calculateDamage(
          targetToken.spec,
          targetRuntime,
          finalDamage,
          weaponSpec.damageType,
          attackerPos,
          targetPos
        );
        const empResult = calculateEmpDamage(finalEmpDamage, targetToken.spec, targetRuntime);

        const newHull = Math.round(Math.max(0, (targetRuntime.hull ?? 0) - damageResult.hullDamage));
        const newArmor = [...(targetRuntime.armor ?? [0, 0, 0, 0, 0, 0])];
        if (damageResult.armorQuadrant >= 0 && damageResult.armorQuadrant < 6) {
          newArmor[damageResult.armorQuadrant] = Math.round(Math.max(0, newArmor[damageResult.armorQuadrant]! - damageResult.armorDamage));
        }
        const newFluxHard = Math.round(
          (targetRuntime.fluxHard ?? 0) + damageResult.fluxGenerated + empResult.fluxGenerated
        );
        const newFluxSoft = Math.round(targetRuntime.fluxSoft ?? 0);
        const newTotalFlux = newFluxHard + newFluxSoft;
        const destroyed = newHull <= 0;
        const overloaded = newTotalFlux >= Math.round(targetToken.spec.fluxCapacity ?? 0) && !targetRuntime.overloaded;

        const targetUpdates: Record<string, unknown> = {
          hull: newHull,
          armor: newArmor,
          fluxHard: newFluxHard,
          overloaded,
          destroyed,
        };

        if (overloaded) {
          targetUpdates["overloadTime"] = 1;
          if (targetRuntime.shield) {
            targetUpdates["shield"] = { active: false, direction: targetRuntime.shield.direction ?? 0 };
          }
          if (targetRuntime.weapons) {
            targetUpdates["weapons"] = targetRuntime.weapons.map((w: any) => ({
              ...w,
              state: w.state === "READY" || w.state === "COOLDOWN" ? "DISABLED" : w.state,
            }));
          }
        }

        // 累计快照：后续弹丸以本发结算后的状态为准
        targetStates.set(target.targetId, {
          ...targetRuntime,
          hull: newHull,
          armor: newArmor,
          fluxHard: newFluxHard,
          overloaded,
          destroyed,
          ...(overloaded && targetRuntime.shield ? { shield: { active: false, direction: targetRuntime.shield.direction ?? 0 } } : {}),
          ...(overloaded && targetUpdates["weapons"] ? { weapons: targetUpdates["weapons"] as typeof targetRuntime.weapons } : {}),
        });

        events.push(createEngineEvent("attack", ship.$id, {
          attackerId: ship.$id,
          targetId: target.targetId,
          weaponId: alloc.mountId,
          weaponName: mount.displayName ?? alloc.mountId,
          targetName: targetToken.metadata?.name ?? target.targetId,
          projectileCount: projectilesPerShot,
          damageType: weaponSpec.damageType,
          baseDamage: Math.round(weaponSpec.damage),
          distance: Math.round(distanceBetween(attackerPos, targetPos)),
          hitDamage: Math.round(attackResult.damage),
          finalDamage,
          empDamage: finalEmpDamage,
          hullDamage: Math.round(damageResult.hullDamage),
          armorDamage: Math.round(damageResult.armorDamage),
          armorQuadrant: damageResult.armorQuadrant,
          shieldHit: damageResult.shieldHit,
          fluxGenerated: Math.round(damageResult.fluxGenerated + empResult.fluxGenerated),
          destroyed,
          overloaded,
        }));

        if (overloaded) {
          events.push(createEngineEvent("overload", target.targetId, {
            tokenId: target.targetId,
            tokenName: targetToken.metadata?.name ?? target.targetId,
            totalFlux: newTotalFlux,
            fluxCapacity: Math.round(targetToken.spec.fluxCapacity ?? 0),
          }));
        }

        if (destroyed) {
          events.push(createEngineEvent("destroyed", target.targetId, {
            tokenId: target.targetId,
            tokenName: targetToken.metadata?.name ?? target.targetId,
          }));
        }
      }
    }

    updatedWeapons[weaponIdx] = {
      ...weaponRuntime,
      state: "FIRED" as const,
      currentHeading: Math.round(angleBetween(attackerPos, lastHitTargetPos)),
    };
  }

  // 被摧毁后不再接受后续武器的射击（按累计状态判定）
  for (const [tokenId, targetRuntime] of targetStates) {
    runtimeUpdates.push({
      tokenId,
      updates: {
        hull: targetRuntime.hull,
        armor: targetRuntime.armor,
        fluxHard: targetRuntime.fluxHard,
        overloaded: targetRuntime.overloaded,
        destroyed: targetRuntime.destroyed,
        ...(targetRuntime.overloadTime !== undefined ? { overloadTime: targetRuntime.overloadTime } : {}),
        ...(targetRuntime.shield ? { shield: targetRuntime.shield } : {}),
        ...(targetRuntime.weapons ? { weapons: targetRuntime.weapons } : {}),
      } as Record<string, unknown>,
    });
  }

  const attackerUpdates = resolveOverload(
    ship,
    attackerSpec,
    attackerRuntime,
    (attackerRuntime.fluxSoft ?? 0) + totalFluxCost,
    updatedWeapons,
    events
  );

  // 开火消耗本回合舰船开火机会（与武器 FIRED 状态一起保证一回合只开火一次）
  attackerUpdates["hasFired"] = true;

  runtimeUpdates.push({ tokenId: ship.$id, updates: attackerUpdates });

  return { runtimeUpdates, events };
}

export function applyDeviation(context: EngineContext): EngineResult {
  const { state, ship } = context;
  const payload = context.payload as Record<string, unknown>;

  if (!ship) return { runtimeUpdates: [], events: [], error: { code: "TOKEN_NOT_FOUND", message: "舰船不存在" } };

  const runtimeUpdates: TokenRuntimeUpdate[] = [];
  const events: ReturnType<typeof createEngineEvent>[] = [];

  const allocations = parseAllocations(payload["allocations"]);
  if (allocations.length === 0) return { runtimeUpdates, events };

  if (ship.runtime?.destroyed) {
    return { runtimeUpdates, events, error: { code: "ATTACK_INVALID", message: "舰船已摧毁，无法行动" } };
  }
  if (ship.runtime?.hasFired) {
    return { runtimeUpdates, events, error: { code: "ATTACK_INVALID", message: "本回合已开火" } };
  }

  // 偏差同样是一次开火，必须满足与攻击一致的分配合法性
  const validation = validateAttackAllocations(ship, allocations);
  if (!validation.valid) {
    return { runtimeUpdates, events, error: { code: "ATTACK_INVALID", message: validation.errors.join("; ") } };
  }

  const attackerSpec = ship.spec;
  const attackerRuntime = ship.runtime;
  const attackerPos = attackerRuntime.position ?? { x: 0, y: 0 };
  let totalFluxCost = 0;
  const updatedWeapons = attackerRuntime.weapons ? [...attackerRuntime.weapons] : [];

  for (const alloc of allocations) {
    const mount = attackerSpec.mounts?.find((m) => m.id === alloc.mountId);
    const weaponIdx = updatedWeapons.findIndex((w) => w.mountId === alloc.mountId);
    if (weaponIdx === -1 || !mount) continue;
    const weaponRuntime = updatedWeapons[weaponIdx];
    if (!weaponRuntime) continue;
    const weaponSpec = mount.weapon?.spec;
    if (!weaponSpec) continue;

    let lastTargetPos = attackerPos;

    for (const target of alloc.targets) {
      const targetToken = state.tokens[target.targetId];
      if (!targetToken) continue;
      const targetRuntime = targetToken.runtime;
      if (!targetRuntime || targetRuntime.destroyed) continue;
      lastTargetPos = targetRuntime.position ?? { x: 0, y: 0 };

      events.push(createEngineEvent("deviation", ship.$id, {
        attackerId: ship.$id,
        targetId: target.targetId,
        weaponId: alloc.mountId,
        weaponName: mount.displayName ?? alloc.mountId,
        targetName: targetToken.metadata?.name ?? target.targetId,
      }));

      totalFluxCost += Math.max(0, target.shotCount) * (weaponSpec.fluxCostPerShot ?? 0);
    }

    updatedWeapons[weaponIdx] = {
      ...weaponRuntime,
      state: "FIRED" as const,
      currentHeading: Math.round(angleBetween(attackerPos, lastTargetPos)),
    };
  }

  const attackerUpdates = resolveOverload(
    ship,
    attackerSpec,
    attackerRuntime,
    (attackerRuntime.fluxSoft ?? 0) + totalFluxCost,
    updatedWeapons,
    events
  );
  attackerUpdates["hasFired"] = true;

  runtimeUpdates.push({ tokenId: ship.$id, updates: attackerUpdates });

  return { runtimeUpdates, events };
}