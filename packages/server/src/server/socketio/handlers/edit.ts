/**
 * edit namespace handlers — 编辑态下的舰船/房间操作
 */
import { err } from "./err.js";
import { MovementPhase, ErrorCodes, GamePhase, eliminationWinner, createBattleLogEvent } from "@vt/data";
import type { WsPayload, WsResponseData, TokenRuntime } from "@vt/data";
import type { RpcContext } from "../RpcServer.js";
import { executeTurnAdvance, replaceInitiativeOrder, validateTurnAdvance } from "../../../core/engine/flow/TurnFlowController.js";
import { createFullArmor, normalizeTokenRuntime } from "../../../core/state/tokenFactory.js";

/**
 * 玩家（非房主）通过 edit:token 只能改自己舰船的名字。
 * 房主保留完整 DM 编辑能力；推演结案后任何人都不能再编辑。
 */
export function assertTokenEditAllowed(p: WsPayload<"edit:token">, ctx: RpcContext): void {
    // 推演已结案后不再接受任何舰船编辑
    if (ctx.room?.getStateManager().getState().battleResult) {
        throw err("推演已结束", ErrorCodes.INVALID_PHASE);
    }
    if (ctx.room?.creatorId === ctx.playerId) return;
    if (p.action !== "rename" || !p.displayName) {
        throw err("只有房主可以编辑舰船", ErrorCodes.NOT_HOST);
    }
    ctx.requireTokenControl(p.tokenId ?? "");
}

export const editHandlers = {
    token: async (payload: unknown, ctx: RpcContext): Promise<WsResponseData<"edit:token">> => {
        ctx.requireRoom();
        const p = payload as WsPayload<"edit:token">;
        const room = ctx.room!;

        assertTokenEditAllowed(p, ctx);

        switch (p.action) {
            case "modify": {
                if (!p.tokenId) throw err("需要 tokenId", ErrorCodes.TOKEN_ID_REQUIRED);
                if (!p.path) throw err("需要 path", ErrorCodes.PATH_REQUIRED);
                const token = room.getCombatToken(p.tokenId);
                if (!token) throw err("舰船不存在", ErrorCodes.TOKEN_NOT_FOUND);
                ctx.state.updateToken(p.tokenId, p.path, p.value, ctx.editLogContext(p.reason));
                return;
            }
            case "remove": {
                if (!p.tokenId) throw err("需要 tokenId", ErrorCodes.TOKEN_ID_REQUIRED);
                const token = room.getCombatToken(p.tokenId);
                if (!token) throw err("舰船不存在", ErrorCodes.TOKEN_NOT_FOUND);
                ctx.state.removeToken(p.tokenId, ctx.editLogContext(p.reason));
                return;
            }
            case "heal": {
                if (!p.tokenId) throw err("需要 tokenId", ErrorCodes.TOKEN_ID_REQUIRED);
                if (p.amount == null) throw err("需要 amount", ErrorCodes.AMOUNT_REQUIRED);
                const token = room.getCombatToken(p.tokenId);
                if (!token) throw err("舰船不存在", ErrorCodes.TOKEN_NOT_FOUND);
                const newHull = Math.min(token.spec.maxHitPoints, (token.runtime?.hull ?? 0) + p.amount);
                ctx.state.updateToken(p.tokenId, "runtime/hull", newHull, ctx.editLogContext(p.reason ?? `恢复 ${p.amount} 船体`));
                return;
            }
            case "damage": {
                if (!p.tokenId) throw err("需要 tokenId", ErrorCodes.TOKEN_ID_REQUIRED);
                if (p.amount == null) throw err("需要 amount", ErrorCodes.AMOUNT_REQUIRED);
                const token = room.getCombatToken(p.tokenId);
                if (!token) throw err("舰船不存在", ErrorCodes.TOKEN_NOT_FOUND);
                const newHull = Math.max(0, (token.runtime?.hull ?? 0) - p.amount);
                const destroyed = newHull <= 0;
                ctx.state.updateToken(p.tokenId, "runtime/hull", newHull, ctx.editLogContext(p.reason ?? `受到 ${p.amount} 伤害`));
                if (destroyed) {
                    ctx.state.updateToken(p.tokenId, "runtime/destroyed", true, ctx.editLogContext("舰船被摧毁"));
                }
                return;
            }
            case "restore": {
                if (!p.tokenId) throw err("需要 tokenId", ErrorCodes.TOKEN_ID_REQUIRED);
                const token = room.getCombatToken(p.tokenId);
                if (!token) throw err("舰船不存在", ErrorCodes.TOKEN_NOT_FOUND);
                ctx.state.updateTokenRuntime(p.tokenId, {
                    hull: token.spec.maxHitPoints,
                    armor: Array(6).fill(token.spec.armorMaxPerQuadrant) as [number, number, number, number, number, number],
                    fluxSoft: 0,
                    fluxHard: 0,
                    overloaded: false,
                    destroyed: false,
                });
                return;
            }
            case "reset": {
                if (!p.tokenId) throw err("需要 tokenId", ErrorCodes.TOKEN_ID_REQUIRED);
                const token = room.getCombatToken(p.tokenId);
                if (!token) throw err("舰船不存在", ErrorCodes.TOKEN_NOT_FOUND);
                const previous = token.runtime;
                // 重置只清战斗状态：身份（派系/归属/名称）、护盾朝向、武器挂载都从 previous 保留
                const runtime: TokenRuntime = {
                    ...normalizeTokenRuntime(previous, token.spec),
                    heading: 0,
                    hull: token.spec.maxHitPoints,
                    armor: createFullArmor(token.spec),
                    fluxSoft: 0,
                    fluxHard: 0,
                    overloaded: false,
                    destroyed: false,
                    hasFired: false,
                    venting: false,
                    movement: {
                        currentPhase: MovementPhase.A,
                        hasMoved: false,
                        phaseAUsed: 0,
                        turnAngleUsed: 0,
                        phaseCUsed: 0,
                        phaseALock: null,
                        phaseCLock: null,
                    },
                    weapons: (previous?.weapons ?? []).map(w => ({ ...w, state: "READY" as const, cooldownRemaining: 0 })),
                    actionSequence: (previous?.actionSequence ?? 0) + 1,
                };
                ctx.state.setToken(p.tokenId, { ...token, runtime }, ctx.editLogContext(p.reason ?? "重置状态"));
                return;
            }
            case "rename": {
                if (!p.tokenId) throw err("需要 tokenId", ErrorCodes.TOKEN_ID_REQUIRED);
                if (!p.displayName) throw err("需要 displayName", ErrorCodes.DISPLAY_NAME_REQUIRED);
                const token = room.getCombatToken(p.tokenId);
                if (!token) throw err("舰船不存在", ErrorCodes.TOKEN_NOT_FOUND);
                ctx.state.updateToken(p.tokenId, "runtime/displayName", p.displayName, ctx.editLogContext(p.reason ?? `更名为 ${p.displayName}`));
                return { tokenId: p.tokenId, displayName: p.displayName };
            }
            default:
                throw err("未知操作", ErrorCodes.UNKNOWN_ACTION);
        }
    },

    room: async (payload: unknown, ctx: RpcContext) => {
        ctx.requireHost();
        const p = payload as WsPayload<"edit:room">;
        const current = ctx.state.getState();
        if (current.battleResult) throw err("推演已结束", ErrorCodes.INVALID_PHASE);

        switch (p.action) {
            case "finish_battle": {
                const winnerFaction = eliminationWinner(current.tokens);
                if (winnerFaction === undefined) throw err("未达到歼灭条件", ErrorCodes.INVALID_PHASE);
                ctx.state.mutateAndBroadcast((draft) => {
                    draft.battleResult = { winnerFaction, turn: current.turnCount };
                    draft.phase = GamePhase.SETTLEMENT;
                    draft.activeFaction = undefined;
                    draft.initiativeIndex = undefined;
                    for (const player of Object.values(draft.players)) player.isReady = false;
                });
                const verdict = winnerFaction === null ? "双方全灭，平局" : `${current.factions?.[winnerFaction]?.name ?? winnerFaction}获胜`;
                ctx.state.appendLog(createBattleLogEvent("system", { message: `第 ${current.turnCount} 回合结案：${verdict}` }));
                return;
            }
            case "set_modifier": {
                if (!p.key) throw err("需要 key", ErrorCodes.KEY_REQUIRED);
                if (p.value == null) throw err("需要 value", ErrorCodes.VALUE_REQUIRED);
                ctx.state.setGlobalModifier(p.key, p.value);
                return;
            }
            case "remove_modifier": {
                if (!p.key) throw err("需要 key", ErrorCodes.KEY_REQUIRED);
                ctx.state.removeGlobalModifier(p.key);
                return;
            }
            case "force_end_turn": {
                const room = ctx.room!;
                const state = room.getStateManager().getState();
                const isHost = ctx.playerId === state.ownerId;

                const validation = validateTurnAdvance(state, isHost);
                if (!validation.valid) {
                    throw err(validation.error ?? "无法推进回合", ErrorCodes.INVALID_PHASE);
                }

                const result = executeTurnAdvance(state);

                ctx.state.applyTurnAdvanceResult(result);
                ctx.state.resetAllPlayersReady();
                return;
            }
            case "set_phase": {
                if (!p.phase) throw err("需要 phase", ErrorCodes.PHASE_REQUIRED);
                ctx.state.changePhase(p.phase);
                return;
            }
            case "set_turn": {
                if (p.turn == null) throw err("需要 turn", ErrorCodes.TURN_REQUIRED);
                ctx.state.changeTurn(p.turn);
                return;
            }
            case "set_faction": {
                if (!p.playerId) throw err("需要 playerId", ErrorCodes.PLAYER_ID_REQUIRED);
                if (!p.faction) throw err("需要 faction", ErrorCodes.FACTION_REQUIRED);
                const state = ctx.state.getState();
                if (!state.factions || !state.factions[p.faction]) {
                    throw err("派系不存在", ErrorCodes.FACTION_NOT_FOUND);
                }
                const oldFaction = state.players[p.playerId]?.faction;
                ctx.state.updatePlayer(p.playerId, { faction: p.faction });

                const updatedState = ctx.state.getState();
                const order = updatedState.initiativeOrder ?? [];
                let needsUpdate = false;
                let newOrder = [...order];

                if (!order.includes(p.faction)) {
                    newOrder.push(p.faction);
                    needsUpdate = true;
                }

                if (oldFaction && oldFaction !== p.faction && !oldFaction.startsWith("preset:")) {
                    const hasPlayers = Object.values(updatedState.players).some(
                        (pl) => pl?.connected && pl?.faction === oldFaction
                    );
                    if (!hasPlayers && oldFaction !== updatedState.activeFaction) {
                        newOrder = newOrder.filter((id) => id !== oldFaction);
                        needsUpdate = true;
                    }
                }

                if (needsUpdate) {
                    ctx.state.mutateAndBroadcast((draft) => {
                        replaceInitiativeOrder(draft, newOrder);
                    });
                }
                return;
            }
            default:
                throw err("未知操作", ErrorCodes.UNKNOWN_ACTION);
        }
    },
};
