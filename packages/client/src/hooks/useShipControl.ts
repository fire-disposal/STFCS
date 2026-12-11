import { useGameStore, useGameActiveFaction } from "@/state/stores/gameStore";
import type { CombatToken } from "@vt/data";

/**
 * 玩家对某艘舰船的行动权（与 game:action 服务端校验一致）：
 * - 非行动阶段或舰船已摧毁：不能行动
 * - 只有当前行动派系的舰船能行动（房主代控也一样；DM 越权改状态走 edit:token）
 * - 房主可代控当前行动方任意舰船，玩家只能操作自己的舰船
 */
export function getShipControlReason(token: CombatToken | null, playerId: string | null): string | null {
	const state = useGameStore.getState().state;
	if (!token) return "未选择舰船";
	if (state?.phase !== "FACTION_ACTION") return "当前阶段不允许操作";
	if (token.runtime?.destroyed) return "舰船已摧毁";
	if (!playerId) return "未登录";

	if (!token.runtime?.faction) return "舰船缺少派系";
	if (!state.activeFaction) return "当前没有行动派系";
	if (token.runtime.faction !== state.activeFaction) return "不是你的派系回合";

	const isHost = state.ownerId === playerId || state.players[playerId]?.role === "HOST";
	if (!isHost && token.runtime?.ownerId !== playerId) return "无权操作此舰船";
	return null;
}

/** 当前玩家是否可以操作该舰船；无法操作时 reason 说明原因 */
export function useShipControl(token: CombatToken | null): { canControl: boolean; reason: string | null } {
	const playerId = useGameStore((s) => s.playerId);
	useGameActiveFaction(); // 订阅行动派系，派系切换时重新计算
	const reason = getShipControlReason(token, playerId);
	return { canControl: reason === null, reason };
}

/**
 * 面板级门禁：在行动权之上叠加舰船自身与连接状态，返回第一条不可操作原因。
 * 面板只需展示 reason 一次，避免每个按钮各说一遍。
 */
export function getShipGateReason(
	token: CombatToken | null,
	opts: {
		panelCanControl: boolean;
		available: boolean;
		requiresRuntime?: boolean;
		extraChecks?: Array<{ ok: boolean; reason: string }>;
	},
): string | null {
	const { panelCanControl, available, requiresRuntime = true, extraChecks = [] } = opts;
	if (!panelCanControl) return "当前不可操作";
	if (!token) return "未选择舰船";
	if (requiresRuntime && !token.runtime) return "舰船数据缺失";
	if (token.runtime?.destroyed) return "舰船已摧毁";
	const controlReason = getShipControlReason(token, useGameStore.getState().playerId);
	if (controlReason) return controlReason;
	if (!available) return "未连接房间";
	for (const check of extraChecks) {
		if (!check.ok) return check.reason;
	}
	return null;
}

export default useShipControl;
