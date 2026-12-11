/**
 * game namespace handlers — 玩家行动执行 + 游戏状态查询
 */
import { err } from "./err.js";
import { GamePhase, ErrorCodes, createBattleLogEvent, BattleLogType } from "@vt/data";
import type { WsPayload, BattleLogEvent } from "@vt/data";
import type { RpcContext } from "../RpcServer.js";
import { calculateShipWeaponTargets } from "../../../core/engine/rules/targeting.js";
import { applyAction, CLIENT_ACTION_MAP } from "../../../core/engine/applyAction.js";

/**
 * game:action 的行动权校验（阶段 / 舰船 / 派系 / 操作类型）。
 * 同步抛错；控制器或玩家任何一方不满足条件都无法执行。
 */
export function assertGameActionAllowed(p: WsPayload<"game:action">, ctx: RpcContext): string {
    const state = ctx.room!.getStateManager().getState();
    if (state.phase !== GamePhase.FACTION_ACTION) {
        throw err("当前阶段不允许操作", ErrorCodes.INVALID_PHASE);
    }

    const token = ctx.room!.getCombatToken(p.tokenId);
    if (!token) throw err("舰船不存在", ErrorCodes.TOKEN_NOT_FOUND);
    if (token.runtime?.destroyed) throw err("舰船已摧毁，无法行动", ErrorCodes.TOKEN_DESTROYED);

    // 派系回合对所有玩家一视同仁：只有当前行动派系的舰船能行动。
    // 房主代控他人舰船同样受限；确需让敌对舰船提前行动，走 edit:token 的 DM 裁决。
    if (!token.runtime?.faction) throw err("舰船缺少派系", ErrorCodes.FACTION_REQUIRED);
    if (!state.activeFaction) throw err("当前没有行动派系", ErrorCodes.INVALID_PHASE);
    if (token.runtime.faction !== state.activeFaction) throw err("不是你的派系回合", ErrorCodes.NOT_YOUR_TURN);

    // 控制权：房主可代控当前行动方的任意舰船，玩家只能操作自己的舰船
    ctx.requireTokenControl(p.tokenId);

    const actionType = CLIENT_ACTION_MAP[p.action];
    if (!actionType) {
        throw err(`未知操作: ${p.action}`, ErrorCodes.UNKNOWN_ACTION);
    }
    return actionType;
}

export const gameHandlers = {
    action: async (payload: unknown, ctx: RpcContext) => {
        ctx.requireRoom();
        ctx.requirePlayer();
        const p = payload as WsPayload<"game:action">;

        if (ctx.room!.getStateManager().getState().battleResult) {
            throw err("推演已结束", ErrorCodes.INVALID_PHASE);
        }

        const actionType = assertGameActionAllowed(p, ctx);

        // 统一委托给 Engine 层
        const result = applyAction(ctx.room!.getStateManager().getState(), actionType, ctx.playerId, p);

        if (result.error) {
            throw err(result.error.message, result.error.code);
        }

        // 执行 Engine 层返回的更新指令
        for (const update of result.runtimeUpdates) {
            ctx.state.updateTokenRuntime(update.tokenId, update.updates as Record<string, unknown>);
        }

        // 写入 战斗日志（Engine 已对目标进行更新，token 名称取当前状态）
        const currentToken = ctx.room!.getCombatToken(p.tokenId);
        const tokenName = currentToken?.runtime?.displayName ?? currentToken?.metadata?.name ?? p.tokenId;

        for (const event of result.events) {
            const logEntry: BattleLogEvent = createBattleLogEvent(event.type, {
                ...event.data,
                tokenId: p.tokenId,
                tokenName,
                action: p.action,
            });

            // 写入 room state（持久化）
            ctx.state.appendLog(logEntry);
        }
    },

    query: async (payload: unknown, ctx: RpcContext) => {
        ctx.requireRoom();
        const p = payload as WsPayload<"game:query">;
        const room = ctx.room!;
        const token = room.getCombatToken(p.tokenId);
        if (!token) throw err("舰船不存在", ErrorCodes.TOKEN_NOT_FOUND);
        switch (p.type) {
            case "targets":
                const allTokens = room.getCombatTokens();
                const targetingResult = calculateShipWeaponTargets(token, allTokens);
                return { result: targetingResult };
            case "movement":
                return { result: token.runtime?.movement ?? { phaseAUsed: 0, phaseCUsed: 0, turnAngleUsed: 0 } };
            case "ownership":
                return { result: { ownerId: token.runtime?.ownerId ?? null, faction: token.runtime?.faction ?? null } };
            case "combat_state":
                return { result: { hull: token.runtime?.hull ?? null, flux: (token.runtime?.fluxSoft ?? 0) + (token.runtime?.fluxHard ?? 0), overloaded: token.runtime?.overloaded ?? null } };
            case "weapon_state": {
                const mountId = p.mountId;
                if (!mountId) throw err("需要 mountId", ErrorCodes.MOUNT_ID_REQUIRED);
                const weaponRuntime = token.runtime?.weapons?.find((w: { mountId: string }) => w.mountId === mountId);
                if (!weaponRuntime) throw err("武器不存在", ErrorCodes.WEAPON_NOT_FOUND);
                return { result: weaponRuntime };
            }
            default:
                throw err(`未知查询类型: ${p.type}`, ErrorCodes.UNKNOWN_QUERY_TYPE);
        }
    },

    roll_dice: async (payload: unknown, ctx: RpcContext) => {
        ctx.requireRoom();
        const p = payload as WsPayload<"game:roll_dice">;

        const diceSides: Record<string, number> = { d4: 4, d6: 6, d8: 8, d10: 10, d12: 12, d20: 20, d100: 100 };
        const sides = diceSides[p.diceType];
        if (!sides) throw err(`无效骰子类型: ${p.diceType}`, ErrorCodes.UNKNOWN_ACTION);

        const results: number[] = [];
        for (let i = 0; i < p.count; i++) {
            results.push(Math.floor(Math.random() * sides) + 1);
        }
        const sum = results.reduce((a, b) => a + b, 0);

        ctx.state.appendLog(createBattleLogEvent(BattleLogType.ROLL, {
            playerId: ctx.playerId,
            playerName: ctx.playerName,
            diceType: p.diceType,
            sides,
            count: p.count,
            results,
            sum,
        }));

        return { diceType: p.diceType, count: p.count, results, sum };
    },
};
