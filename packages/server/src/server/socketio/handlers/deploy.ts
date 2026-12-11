/**
 * deploy namespace handlers — 舰船部署（从预设创建实例）
 */
import { err } from "./err.js";
import { ErrorCodes, findCollidingShips, createBattleLogEvent } from "@vt/data";
import type { WsPayload, WsResponseData } from "@vt/data";
import type { RpcContext } from "../RpcServer.js";
import { generateShortId } from "../../utils/shortId.js";
import { createDeployedToken } from "../../../core/state/tokenFactory.js";

export const deployHandlers = {
    token: async (payload: unknown, ctx: RpcContext): Promise<WsResponseData<"deploy:token">> => {
        ctx.requireRoom();
        const p = payload as WsPayload<"deploy:token">;
        const room = ctx.room!;

        if (!p.preset) throw err("需要预设数据", ErrorCodes.TOKEN_DATA_REQUIRED);
        if (room.getStateManager().getState().battleResult) {
            throw err("推演已结束", ErrorCodes.INVALID_PHASE);
        }

        const baseName = p.preset.metadata?.name ?? p.preset.$presetRef?.split(":").pop() ?? "舰船";
        const ship = p.preset; // 载荷已是完整库存配置；空挂载/脱装/运输舰原样部署

        const tokenId = `token_${generateShortId()}_${Date.now()}`;

        const existingTokens = room.getCombatTokens();
        const sameTypeCount = existingTokens.filter(t => {
            const existingBaseName = t.metadata?.name ?? t.$presetRef?.split(":").pop() ?? "舰船";
            return existingBaseName === baseName;
        }).length;
        const displayName = `${baseName} ${sameTypeCount + 1}`;

        const spec = ship.spec;
        const deployPos = p.position ?? { x: 0, y: 0 };
        const deployHeading = p.heading ?? 0;
        const deployHalfW = (spec.width ?? 30) / 2;
        const deployHalfL = (spec.length ?? 50) / 2;

        const collidingIds = findCollidingShips(
            deployPos, deployHeading, deployHalfW, deployHalfL,
            "__deploying__", existingTokens
        );
        if (collidingIds.length > 0) {
            throw err("部署位置与现有舰船碰撞", ErrorCodes.DEPLOY_COLLISION);
        }

        const playerState = room.getStateManager().getState().players?.[ctx.playerId];
        const defaultFaction = playerState?.faction ?? room.getStateManager().getState().initiativeOrder?.[0] ?? "preset:faction:player-alliance";
        const deployFaction = p.faction ?? defaultFaction;

        const createToken = createDeployedToken({
            $id: tokenId,
            inventory: ship,
            position: deployPos,
            heading: deployHeading,
            faction: deployFaction,
            ownerId: ctx.playerId,
            displayName,
        });

        ctx.state.setToken(tokenId, createToken);

        ctx.state.appendLog(createBattleLogEvent("deploy", {
            playerId: ctx.playerId,
            playerName: ctx.playerName,
            tokenId,
            tokenName: displayName,
            presetId: p.preset.$id,
            presetName: baseName,
            faction: deployFaction,
            position: deployPos,
            heading: deployHeading,
        }));

        return { tokenId, displayName };
    },
};
