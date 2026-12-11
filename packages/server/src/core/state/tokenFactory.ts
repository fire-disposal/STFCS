/**
 * 战斗 Token 工厂 —— 所有创建路径（deploy / DM 编辑）共用同一套 runtime 初始化
 */

import type { CombatToken, TokenRuntime, TokenSpec } from "@vt/data";

/** 六象限满护甲 */
export function createFullArmor(spec: TokenSpec | undefined): [number, number, number, number, number, number] {
	const armorMax = Math.round(spec?.armorMaxPerQuadrant ?? 0);
	return [armorMax, armorMax, armorMax, armorMax, armorMax, armorMax];
}

/** 由挂载点生成武器运行时（每个带武器的挂载点一个 READY 槽位） */
export function createWeaponRuntimes(spec: TokenSpec | undefined): NonNullable<TokenRuntime["weapons"]> {
	return (spec?.mounts ?? [])
		.filter(mount => mount.weapon)
		.map(mount => ({ mountId: mount.id, state: "READY" as const }));
}

/**
 * 把 CombatToken 上可能缺失（历史数据 / 手工构造）的运行时字段按 spec 补全。
 * 只读 runtime，不修改入参对象。
 */
export function normalizeCombatToken(token: CombatToken): CombatToken {
	return { ...token, runtime: normalizeTokenRuntime(token.runtime, token.spec) };
}

/** 入参允许缺省 runtime（部署时只给身份/位置，资源与武器由 normalize 补全） */
export type TokenSeed = Omit<CombatToken, "runtime"> & { runtime: Partial<TokenRuntime> };

export function normalizeTokenRuntime(runtime: Partial<TokenRuntime> | undefined, spec: TokenSpec | undefined): TokenRuntime {
	return {
		...runtime,
		position: runtime?.position ?? { x: 0, y: 0 },
		heading: runtime?.heading ?? 0,
		hull: runtime?.hull ?? Math.round(spec?.maxHitPoints ?? 100),
		armor: runtime?.armor && runtime.armor.length === 6 ? runtime.armor : createFullArmor(spec),
		fluxSoft: runtime?.fluxSoft ?? 0,
		fluxHard: runtime?.fluxHard ?? 0,
		shield: spec?.shield ? (runtime?.shield ?? { active: false, direction: 0 }) : runtime?.shield,
		overloaded: runtime?.overloaded ?? false,
		overloadTime: runtime?.overloadTime ?? 1,
		destroyed: runtime?.destroyed ?? false,
		hasFired: runtime?.hasFired ?? false,
		venting: runtime?.venting ?? false,
		weapons: runtime?.weapons ?? (spec?.mounts ? createWeaponRuntimes(spec) : []),
		movement: runtime?.movement ?? ({
			currentPhase: "A",
			hasMoved: false,
			phaseAUsed: 0,
			turnAngleUsed: 0,
			phaseCUsed: 0,
			phaseALock: null,
			phaseCLock: null,
		} satisfies Partial<TokenRuntime["movement"]>),
		actionSequence: runtime?.actionSequence ?? 0,
	};
}

export interface DeployTokenOptions {
	$id: string;
	/** 部署使用的库存/预设数据（只读取 spec/metadata/$presetRef） */
	inventory: Pick<CombatToken, "$presetRef" | "spec" | "metadata">;
	position: { x: number; y: number };
	heading: number;
	faction: string;
	ownerId: string;
	displayName: string;
}

/** 从库存/预设创建一个完整、可参战的战斗 Token */
export function createDeployedToken(options: DeployTokenOptions): CombatToken {
	const { inventory } = options;
	const seed: TokenSeed = {
		$id: options.$id,
		$presetRef: inventory.$presetRef,
		spec: inventory.spec,
		metadata: {
			...inventory.metadata,
			owner: options.ownerId,
		},
		runtime: {
			position: options.position,
			heading: options.heading,
			faction: options.faction,
			ownerId: options.ownerId,
			displayName: options.displayName,
		},
	};
	return { ...seed, runtime: normalizeTokenRuntime(seed.runtime, seed.spec) };
}
