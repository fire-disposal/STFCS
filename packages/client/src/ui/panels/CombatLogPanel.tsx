/**
 * CombatLogPanel - 战斗日志面板
 *
 * - 分类过滤（战斗/移动/防御/结算/阶段/系统），空态说明当前过滤
 * - 最新在下：滚到底部即自动跟随，离底可暂停，有新日志时提示
 * - 关键事件（摧毁/过载/回合结算/开局）加高亮；多目标连续射击合并成一条
 * - 同类连续动作用符号表达，不再逐条重复舰船名
 */

import React, { useMemo, useState, useRef, useEffect, useCallback } from "react";
import { Flex, Text, Box } from "@radix-ui/themes";
import { ArrowDown, Pause, Play } from "lucide-react";
import { useGameLogs, useGameTokens } from "@/state/stores/gameStore";
import { BattleLogCategory, BATTLE_LOG_CATEGORY_MAP, BattleLogType } from "@vt/data";
import type { BattleLogEvent } from "@vt/data";
import "./fixed-sidebar-panels.css";
import "./combat-log.css";

const RENDER_LIMIT = 300;
/** 距底部小于该值视为跟随最新 */
const FOLLOW_THRESHOLD = 28;

const CATEGORY_META: Record<string, { label: string; color: string }> = {
	[BattleLogCategory.COMBAT]: { label: "战斗", color: "#e74c3c" },
	[BattleLogCategory.MOVEMENT]: { label: "移动", color: "#3498db" },
	[BattleLogCategory.DEFENSE]: { label: "防御", color: "#2ecc71" },
	[BattleLogCategory.SETTLEMENT]: { label: "结算", color: "#f39c12" },
	[BattleLogCategory.PHASE]: { label: "阶段", color: "#9b59b6" },
	[BattleLogCategory.SYSTEM]: { label: "系统", color: "#6b8aaa" },
};

const FILTER_CATEGORIES = [
	null,
	BattleLogCategory.COMBAT,
	BattleLogCategory.MOVEMENT,
	BattleLogCategory.DEFENSE,
	BattleLogCategory.SETTLEMENT,
	BattleLogCategory.PHASE,
	BattleLogCategory.SYSTEM,
] as const;

/** 关键事件：视觉突出，不受过滤影响可单独高亮 */
const KEY_EVENT_TYPES = new Set<string>([
	BattleLogType.DESTROYED,
	BattleLogType.OVERLOADED,
	BattleLogType.ROUND_END,
	BattleLogType.GAME_STARTED,
]);

const NC = {
	DAMAGE: "#e74c3c",
	HULL: "#e74c3c",
	ARMOR: "#e67e22",
	FLUX: "#f1c40f",
	DISSIPATION: "#2ecc71",
	SHIELD: "#2ecc71",
	MOVE: "#3498db",
	ROTATE: "#3498db",
	MUTED: "#6b8aaa",
} as const;

const DICE_COLORS: Record<string, string> = {
	d4: "#9b59b6",
	d6: "#3498db",
	d8: "#2ecc71",
	d10: "#f39c12",
	d12: "#e74c3c",
	d20: "#e67e22",
	d100: "#c0392b",
};

function formatTime(ts: number): string {
	const d = new Date(ts);
	return `${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}:${d.getSeconds().toString().padStart(2, "0")}`;
}

function getTokenName(tokens: Record<string, any>, id?: string): string {
	if (!id) return "";
	const token = tokens[id];
	return token?.runtime?.displayName ?? token?.metadata?.name ?? id?.slice(-6) ?? id ?? "";
}

function formatPosition(pos: unknown): string {
	const p = pos as Record<string, unknown> | null | undefined;
	if (!p || typeof p !== "object") return String(pos ?? "");
	const x = typeof p.x === "number" ? Math.round(p.x) : p.x;
	const y = typeof p.y === "number" ? Math.round(p.y) : p.y;
	return `(${x}, ${y})`;
}

// ============================================================
// 合并：同一时刻同一武器对同一目标的连续射击 → 一条日志
// ============================================================

interface DisplayEntry {
	key: string;
	log: BattleLogEvent;
	/** 合并条数 */
	count: number;
}

function mergeKey(log: BattleLogEvent): string | null {
	if (log.type !== BattleLogType.ATTACK) return null;
	const d = log.data as Record<string, unknown>;
	// 摧毁/过载是独立的关键事件，不参与合并
	if (d["destroyed"] === true || d["overloaded"] === true) return null;
	return `${log.timestamp}|${log.type}|${String(d["attackerId"] ?? "")}|${String(d["weaponId"] ?? "")}|${String(d["targetId"] ?? "")}`;
}

function buildEntries(logs: readonly BattleLogEvent[]): DisplayEntry[] {
	const entries: DisplayEntry[] = [];
	for (const log of logs) {
		const key = mergeKey(log);
		const last = entries[entries.length - 1];
		if (key && last && last.key === key) {
			last.count += 1;
			continue;
		}
		entries.push({ key: key ?? `${log.timestamp}-${entries.length}`, log, count: 1 });
	}
	return entries;
}

// ============================================================
// 渲染
// ============================================================

/** 数值片段，根据语义着色 */
function Num({ color, value }: { color: string; value?: number | string }) {
	if (value == null) return null;
	return <Text style={{ color }}>{value}</Text>;
}

interface LogRendererProps {
	log: BattleLogEvent;
	tokens: Record<string, any>;
}

const LogRenderer: React.FC<LogRendererProps> = React.memo(({ log, tokens }) => {
	const d = log.data as Record<string, unknown>;
	const s = (key: string, fallback = ""): string => (d[key] as string | undefined) ?? fallback;
	const n = (key: string): number | undefined => d[key] as number | undefined;
	const b = (key: string): boolean | undefined => d[key] as boolean | undefined;

	const cat = BATTLE_LOG_CATEGORY_MAP[log.type] ?? BattleLogCategory.SYSTEM;
	const catColor = CATEGORY_META[cat]?.color ?? "#6b8aaa";


	switch (log.type) {
		case BattleLogType.ATTACK: {
			const shieldHit = b("shieldHit") && n("fluxGenerated");
			const armorHit = (n("armorDamage") ?? 0) > 0;
			const hullHit = (n("hullDamage") ?? 0) > 0;
			const empDamage = n("empDamage") ?? 0;
			return (
				<span>
					<Text style={{ color: catColor }}>{s("weaponName") || getTokenName(tokens, s("attackerId"))}</Text>
					<Text color="gray"> → </Text>
					<Text>{s("targetName") || getTokenName(tokens, s("targetId"))}</Text>
					<Text color="gray"> 距<Num color={NC.MUTED} value={n("distance")} /></Text>
					<Text style={{ color: NC.DAMAGE }}> {n("hitDamage")} 伤</Text>
					{armorHit && <Text style={{ color: NC.ARMOR }}> 甲-{n("armorDamage")}</Text>}
					{hullHit && <Text style={{ color: NC.HULL }}> 结构-{n("hullDamage")}</Text>}
					{shieldHit ? <Text style={{ color: NC.SHIELD }}> 护盾+{n("fluxGenerated")} 辐能</Text> : null}
					{empDamage > 0 && <Text style={{ color: NC.SHIELD }}> EMP {empDamage}</Text>}
					{!hullHit && !armorHit && !shieldHit && empDamage === 0 && <Text color="gray"> 未穿透</Text>}
				</span>
			);
		}
		case BattleLogType.DEVIATION:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("weaponName") || getTokenName(tokens, s("attackerId"))}</Text>
					<Text color="gray"> → </Text>
					<Text>{s("targetName") || getTokenName(tokens, s("targetId"))}</Text>
					<Text color="gray"> 偏差未命中</Text>
				</span>
			);
		case BattleLogType.DESTROYED:
			return (
				<span>
					<Text style={{ color: NC.DAMAGE, fontWeight: 600 }}>
						{s("tokenName") || getTokenName(tokens, s("tokenId"))} 被摧毁
					</Text>
				</span>
			);
		case BattleLogType.MOVE: {
			const fwd = n("forward");
			const str = n("strafe");
			const hasFwd = fwd != null && fwd !== 0;
			const hasStr = str != null && str !== 0;
			if (!hasFwd && !hasStr) {
				return (
					<span>
						<Text style={{ color: catColor }}>{s("tokenName")}</Text>
						<Text color="gray"> 原地不动</Text>
					</span>
				);
			}
			return (
				<span>
					<Text style={{ color: catColor }}>{s("tokenName")}</Text>
					{hasFwd && <Text style={{ color: NC.MOVE }}> 前后 {fwd}</Text>}
					{hasStr && <Text style={{ color: NC.MOVE }}> 侧移 {str}</Text>}
				</span>
			);
		}
		case BattleLogType.ROTATE:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("tokenName")}</Text>
					<Text color="gray"> 转向 </Text>
					<Text style={{ color: NC.ROTATE }}>{n("angle")}°</Text>
				</span>
			);
		case BattleLogType.SHIELD_TOGGLE:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("tokenName")}</Text>
					<Text style={{ color: NC.SHIELD }}> {b("active") ? "开启" : "关闭"}护盾</Text>
				</span>
			);
		case BattleLogType.SHIELD_ROTATE:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("tokenName")}</Text>
					<Text color="gray"> 护盾转向 </Text>
					<Text style={{ color: NC.SHIELD }}>{n("direction")}°</Text>
				</span>
			);
		case BattleLogType.VENT:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("tokenName")}</Text>
					<Text style={{ color: NC.DISSIPATION }}> 开始排散</Text>
				</span>
			);
		case BattleLogType.OVERLOADED:
			return (
				<span>
					<Text style={{ color: "#f1c40f", fontWeight: 600 }}>{s("tokenName")} 过载</Text>
					{s("reason") === "shield_upkeep" && <Text color="gray"> 护盾维持</Text>}
				</span>
			);
		case BattleLogType.OVERLOAD_END:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("tokenName")}</Text>
					<Text style={{ color: NC.DISSIPATION }}> 过载恢复</Text>
				</span>
			);
		case BattleLogType.FLUX_SETTLEMENT: {
			const changeType = s("changeType", "neutral");
			const sign = changeType === "increase" ? "+" : changeType === "decrease" ? "-" : "";
			return (
				<span>
					<Text style={{ color: catColor }}>{s("tokenName")}</Text>
					<Text color="gray"> 辐能 </Text>
					<Text style={{ color: NC.FLUX }}>
						{n("fluxBefore")}→{n("fluxAfter")}({sign}{n("fluxChange")})
					</Text>
					{(n("shieldUpkeep") ?? 0) > 0 && <Text style={{ color: NC.SHIELD }}> 护盾 {n("shieldUpkeep")}</Text>}
					{(n("ventingCleared") ?? 0) > 0 && <Text style={{ color: NC.DISSIPATION }}> 排散 {n("ventingCleared")}</Text>}
				</span>
			);
		}
		case BattleLogType.ROUND_END:
			return (
				<span>
					<Text style={{ color: "#f39c12", fontWeight: 600 }}>第 {n("round")} 回合结算</Text>
					<Text color="gray"> 阶段 {s("phase")}</Text>
				</span>
			);
		case BattleLogType.END_TURN:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("tokenName")}</Text>
					<Text color="gray"> 结束回合</Text>
				</span>
			);
		case BattleLogType.ADVANCE_PHASE:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("tokenName")}</Text>
					<Text color="gray"> 推进 {s("fromPhase")}→{s("toPhase")}</Text>
				</span>
			);
		case BattleLogType.DEPLOY: {
			const posStr = d["position"] ? formatPosition(d["position"]) : "";
			return (
				<span>
					<Text style={{ color: catColor }}>{s("playerName")}</Text>
					<Text color="gray"> 部署 </Text>
					<Text style={{ color: catColor }}>{s("presetName") || s("tokenName")}</Text>
					{posStr && <Text style={{ color: NC.MOVE }}> {posStr}</Text>}
					{s("heading") && <Text color="gray"> 朝向 {s("heading")}°</Text>}
				</span>
			);
		}
		case BattleLogType.EDIT:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("playerName")}</Text>
					<Text color="gray"> 编辑 {s("tokenName") || getTokenName(tokens, s("tokenId"))}</Text>
					{s("reason") && <Text color="gray">（{s("reason")}）</Text>}
				</span>
			);
		case BattleLogType.GAME_STARTED:
			return (
				<span>
					<Text style={{ color: "#4fc3ff", fontWeight: 600 }}>推演开始</Text>
					<Text color="gray"> 首轮 {s("firstFaction")}</Text>
				</span>
			);
		case BattleLogType.FACTION_CHANGE:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("fromFaction")}</Text>
					<Text color="gray"> → </Text>
					<Text style={{ color: "#4fc3ff" }}>{s("toFaction")}</Text>
					{n("turn") ? <Text color="gray"> 第 {n("turn")} 回合</Text> : null}
				</span>
			);
		case BattleLogType.PLAYER_JOIN:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("playerName")}</Text>
					<Text color="gray"> 加入{s("faction") ? `（${s("faction")}）` : ""}</Text>
				</span>
			);
		case BattleLogType.PLAYER_LEAVE:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("playerName")}</Text>
					<Text color="gray"> 离开</Text>
				</span>
			);
		case BattleLogType.PING:
			return (
				<span>
					<Text style={{ color: catColor }}>{s("playerName")}</Text>
					<Text color="gray"> 标定 </Text>
					<Text style={{ color: NC.MOVE }}>({n("x")}, {n("y")})</Text>
				</span>
			);
		case BattleLogType.ROLL: {
			const diceColor = DICE_COLORS[s("diceType", "d20")];
			const results = (d["results"] as number[]) ?? [];
			return (
				<span>
					<Text style={{ color: catColor }}>{s("playerName")}</Text>
					<Text style={{ color: diceColor }}> {s("diceType")}×{n("count")}</Text>
					<Text color="gray"> [{results.join(" ")}] =</Text>
					<Text style={{ color: diceColor }}> {n("sum")}</Text>
				</span>
			);
		}
		case BattleLogType.SYSTEM:
			return (
				<span>
					<Text color="gray">{s("message")}</Text>
				</span>
			);
		default:
			return (
				<span>
					<Text color="gray">{log.type}: {JSON.stringify(d)}</Text>
				</span>
			);
	}
});

LogRenderer.displayName = "LogRenderer";

export const CombatLogPanel: React.FC = () => {
	const logs = useGameLogs();
	const tokens = useGameTokens();

	const [filter, setFilter] = useState<string | null>(null);
	const [following, setFollowing] = useState(true);
	const [unread, setUnread] = useState(0);
	const [showOnlyKey, setShowOnlyKey] = useState(false);
	const listRef = useRef<HTMLDivElement>(null);

	const entries = useMemo(() => buildEntries(logs), [logs]);

	const filteredEntries = useMemo(() => {
		let list = entries;
		if (filter) list = list.filter((e) => BATTLE_LOG_CATEGORY_MAP[e.log.type] === filter);
		if (showOnlyKey) list = list.filter((e) => KEY_EVENT_TYPES.has(e.log.type));
		return list.length > RENDER_LIMIT ? list.slice(-RENDER_LIMIT) : list;
	}, [entries, filter, showOnlyKey]);

	const keyCount = useMemo(
		() => entries.reduce((sum, e) => (KEY_EVENT_TYPES.has(e.log.type) ? sum + 1 : sum), 0),
		[entries],
	);

	const lastKeyRef = useRef<string | null>(null);
	const lastLenRef = useRef(0);
	const followRef = useRef(true);

	const scrollToBottom = useCallback(() => {
		const el = listRef.current;
		if (el) el.scrollTop = el.scrollHeight;
		setUnread(0);
	}, []);

	// 新日志到达：跟随则滚到底部，否则累计新增条数（含合并计数变化）
	useEffect(() => {
		const len = filteredEntries.length;
		const last = filteredEntries[len - 1];
		const lastKey = last ? `${last.log.timestamp}-${last.count}` : null;
		const prevLen = lastLenRef.current;
		const isNew = len > prevLen || (lastKey !== null && lastKey !== lastKeyRef.current);
		const added = len > prevLen ? len - prevLen : 1;
		lastLenRef.current = len;
		lastKeyRef.current = lastKey;
		if (!isNew) return;

		if (followRef.current) scrollToBottom();
		else setUnread((n) => n + added);
	}, [filteredEntries, scrollToBottom]);

	// 切换过滤：重算已渲染列表并回到最新
	useEffect(() => {
		setUnread(0);
		lastLenRef.current = 0;
		lastKeyRef.current = null;
		if (followRef.current) scrollToBottom();
	}, [filter, showOnlyKey, scrollToBottom]);

	const setFollow = useCallback((value: boolean) => {
		followRef.current = value;
		setFollowing(value);
	}, []);

	// 手动暂停时视口若仍在底部，后续滚动不再自动恢复跟随
	const handleScroll = useCallback(() => {
		const el = listRef.current;
		if (!el) return;
		if (followRef.current) {
			const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_THRESHOLD;
			if (!atBottom) setFollow(false);
			return;
		}
		if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
			setFollow(true);
			setUnread(0);
		}
	}, [setFollow]);

	const resumeFollow = useCallback(() => {
		setFollow(true);
		scrollToBottom();
	}, [setFollow, scrollToBottom]);

	return (
		<Flex className="combat-log-panel">
			<div className="combat-log-head">
				<div className="combat-log-title-row">
					<span className="combat-log-title">日志</span>
					<span className="combat-log-count">
						{entries.length} 条{filteredEntries.length !== entries.length ? ` / 筛选 ${filteredEntries.length}` : ""}
					</span>
					<span className="combat-log-spacer" />
					{(filter || showOnlyKey) && (
						<button
							type="button"
							className="combat-log-link"
							onClick={() => {
								setFilter(null);
								setShowOnlyKey(false);
							}}
						>
							清除筛选
						</button>
					)}
				</div>
				<div className="combat-log-filters" role="group" aria-label="日志分类过滤">
					<button
						type="button"
						className={`combat-log-chip ${showOnlyKey ? "combat-log-chip--key" : ""}`}
						onClick={() => setShowOnlyKey((v) => !v)}
						aria-pressed={showOnlyKey}
						title="只看摧毁、过载、回合结算与开局"
					>
						关键 {keyCount}
					</button>
					{FILTER_CATEGORIES.map((cat) => {
						const isActive = filter === cat;
						const meta = cat ? CATEGORY_META[cat] : null;
						return (
							<button
								key={cat ?? "__all__"}
								type="button"
								className={`combat-log-chip ${isActive ? "combat-log-chip--active" : ""}`}
								style={isActive && meta ? { color: meta.color, borderColor: meta.color, background: `${meta.color}1f` } : undefined}
								onClick={() => setFilter(cat)}
								aria-pressed={isActive}
							>
								{meta ? meta.label : "全部"}
							</button>
						);
					})}
				</div>
			</div>

			<Box ref={listRef} className="combat-log-list" onScroll={handleScroll}>
				{filteredEntries.length === 0 ? (
					<div className="combat-log-empty">
						<span>
							{logs.length === 0
								? "暂无日志"
								: showOnlyKey
									? "暂无可高亮的关键事件"
									: filter
										? `暂无${CATEGORY_META[filter]?.label ?? ""}记录`
										: "暂无日志"}
						</span>
						{logs.length > 0 && (filter || showOnlyKey) && (
							<button
								type="button"
								className="combat-log-chip"
								onClick={() => {
									setFilter(null);
									setShowOnlyKey(false);
								}}
							>
								显示全部 {entries.length} 条
							</button>
						)}
					</div>
				) : (
					filteredEntries.map((entry) => {
						const log = entry.log;
						const cat = BATTLE_LOG_CATEGORY_MAP[log.type] ?? BattleLogCategory.SYSTEM;
						const catColor = CATEGORY_META[cat]?.color ?? "#6b8aaa";
						const isKey = KEY_EVENT_TYPES.has(log.type);
						return (
							<div
								key={entry.key}
								className={`combat-log-entry ${isKey ? `combat-log-entry--key combat-log-entry--${log.type}` : ""}`}
								style={isKey ? { borderLeftColor: catColor } : undefined}
							>
								<span className="combat-log-dot" style={{ backgroundColor: catColor }} />
								<div className="combat-log-entry__body">
									<LogRenderer log={log} tokens={tokens} />
									{entry.count > 1 && <span className="combat-log-merged">合并 {entry.count} 发</span>}
								</div>
								<span className="combat-log-time">{formatTime(log.timestamp)}</span>
							</div>
						);
					})
				)}
			</Box>

			<div className="combat-log-footer">
				<button
					type="button"
					className={`combat-log-follow ${following ? "combat-log-follow--on" : ""}`}
					onClick={() => (following ? setFollow(false) : resumeFollow())}
					aria-pressed={following}
					title={following ? "暂停自动滚动" : "恢复跟随最新"}
				>
					{following ? <Pause size={10} /> : <Play size={10} />}
					{following ? "跟随中" : "已暂停"}
				</button>
				{!following && unread > 0 && <Text size="1" className="combat-log-unread">+{unread} 条新日志</Text>}
				<Box className="combat-log-spacer" />
				{!following && filteredEntries.length > 0 && (
					<button type="button" className="combat-log-jump" onClick={resumeFollow}>
						<ArrowDown size={10} />
						回到最新
					</button>
				)}
			</div>
		</Flex>
	);
};

export default CombatLogPanel;
