/**
 * TopBar - 游戏顶栏
 *
 * 三组结构：
 * - 对局信息：回合条（终局时替换为终局状态条）、选中舰船状态
 * - 本人身份：房主标记、派系、就绪（结案后隐藏派系与就绪）
 * - 操作：派系选择、存档、玩家、帮助、设置、离开
 *
 * ≥1280px 全部展开；更窄时操作收进「更多」菜单，回合条只保留当前派系。
 */

import React from "react";
import { Settings, LogOut, Check, Users, CircleHelp, MoreHorizontal, Crown, Flag, AlertTriangle, Save } from "lucide-react";
import { DropdownMenu } from "@radix-ui/themes";
import TurnBar from "./TurnBar";
import { ShipStatusBar } from "./ShipStatusBar";
import { FactionSelector } from "./FactionSelector";

import { SaveMenu } from "./SaveMenu";
import { useUIStore } from "@/state/stores/uiStore";
import { useGameAction } from "@/hooks/useGameAction";
import { GamePhase } from "@vt/data";
import {
	useGamePhase,
	useGameTurnCount,
	useGameActiveFaction,
	useGamePlayers,
	useGameState,
	useAllTokens,
	useGamePlayerId,
} from "@/state/stores/gameStore";
import "./top-bar.css";

/** 顶栏展开断点，与 top-bar.css 的媒体查询保持一致 */
export const TOP_BAR_WIDE_QUERY = "(min-width: 1280px)";

interface TopBarProps {
	onSettings: () => void;
	onLeave: () => void;
	onPlayers?: () => void;
	onHelp?: () => void;
	onFactionChange?: (playerId: string, faction: string) => void;
	onFactionDelete?: (factionId: string) => void;
}

type FactionDef = { name: string; color: string; flagAssetId?: string; ownerId?: string; ownerName?: string };

export const TopBar: React.FC<TopBarProps> = ({
	onSettings,
	onLeave,
	onPlayers,
	onHelp,
	onFactionChange,
	onFactionDelete,
}) => {
	// 从 Zustand 直接获取所有游戏状态
	const phase = useGamePhase();
	const turnCount = useGameTurnCount();
	const activeFaction = useGameActiveFaction();
	const players = useGamePlayers();
	const tokens = useAllTokens();
	const gameState = useGameState();
	const playerId = useGamePlayerId();
	const currentPlayer = playerId ? players[playerId] : undefined;
	const currentFaction = currentPlayer?.faction;
	const isHost = currentPlayer?.role === "HOST" || gameState?.ownerId === playerId;
	const { send } = useGameAction();
	const battleResult = gameState?.battleResult;
	const isMyTurn = !battleResult && phase === GamePhase.FACTION_ACTION && !!activeFaction && currentFaction === activeFaction;
	const isReady = currentPlayer?.isReady ?? false;
	const connectedCount = Object.values(players).filter((p) => p.connected).length;
	const factions = (gameState?.factions ?? {}) as Record<string, FactionDef>;
	const currentFactionDef = currentFaction ? factions[currentFaction] : undefined;
	const factionColor = currentFactionDef?.color ?? "#4a9eff";

	const [isWide, setIsWide] = React.useState(() => typeof window !== "undefined" && window.matchMedia(TOP_BAR_WIDE_QUERY).matches);
	React.useEffect(() => {
		const mql = window.matchMedia(TOP_BAR_WIDE_QUERY);
		const onChange = () => setIsWide(mql.matches);
		mql.addEventListener("change", onChange);
		window.addEventListener("resize", onChange);
		return () => {
			mql.removeEventListener("change", onChange);
			window.removeEventListener("resize", onChange);
		};
	}, []);

	// 直接从 uiStore 获取选中的舰船
	const selectedShipId = useUIStore((state) => state.selectedShipId);
	const selectedShip = tokens.find((t) => t.$id === selectedShipId) ?? null;

	const factionControl = !battleResult && (
		<FactionSelector
			currentFaction={currentFaction}
			currentPlayerId={playerId}
			factions={factions}
			onFactionChange={onFactionChange}
			onFactionDelete={onFactionDelete}
		/>
	);

	return (
		<header className={`top-bar${isWide ? "" : " top-bar--compact"}`}>
			<div className="top-bar__info">
				{battleResult ? (
					<div
						className={`top-bar__result${battleResult.winnerFaction === null ? " top-bar__result--draw" : ""}`}
						role="status"
						aria-live="polite"
					>
						{battleResult.winnerFaction === null ? (
							<AlertTriangle size={16} className="top-bar__result-icon" aria-hidden />
						) : (
							<span
								className="top-bar__result-swatch"
								style={{ background: factions[battleResult.winnerFaction]?.color ?? "#4a9eff" }}
								aria-hidden
							/>
						)}
						<span className="top-bar__result-title">
							{battleResult.winnerFaction === null
								? "全灭平局"
								: `${factions[battleResult.winnerFaction]?.name ?? battleResult.winnerFaction} 获胜`}
						</span>
						<span className="top-bar__result-meta">第 {battleResult.turn} 回合结案</span>
						<span className="top-bar__result-hint"><Save size={12} aria-hidden />可在存档中保存战局</span>
					</div>
				) : (
					<TurnBar
						phase={phase}
						turnCount={turnCount}
						activeFaction={activeFaction}
						initiativeOrder={gameState?.initiativeOrder}
						factions={gameState?.factions as Record<string, { name: string; color: string }> | undefined}
						compact={!isWide}
					/>
				)}

				{/* 舰船状态条 */}
				{selectedShip && selectedShip.runtime && (
					<div className="top-bar__ship-status">
						<ShipStatusBar ship={selectedShip} />
					</div>
				)}
			</div>

			<div className="top-bar__identity">
				{isHost && (
					<span className="top-bar__chip top-bar__chip--host" title="房主">
						<Crown size={12} aria-hidden />房主
					</span>
				)}
				<span
					className={`top-bar__chip top-bar__chip--faction${currentFactionDef ? "" : " top-bar__chip--muted"}`}
					style={{ "--fc": factionColor } as React.CSSProperties}
					title={currentFactionDef ? `当前派系：${currentFactionDef.name}` : "未选择派系"}
				>
					<Flag size={12} aria-hidden />
					{currentFactionDef?.name ?? "未选派系"}
				</span>
				{!battleResult && isMyTurn && (
					<button
						type="button"
						className={`top-bar__action-btn top-bar__ready${isReady ? " top-bar__action-btn--ready" : ""}`}
						onClick={() => void send("room:action", { action: "ready" })}
						title={isReady ? "本回合已就绪" : `宣布 ${currentFactionDef?.name ?? "本派系"} 就绪`}
					>
						<Check size={14} aria-hidden />
						{isReady ? "已就绪" : "就绪"}
					</button>
				)}
			</div>

			<div className="top-bar__actions">
				{factionControl}
				<SaveMenu isHost={isHost} inRoom />

				{isWide ? (
					<>
						<button
							type="button"
							className="top-bar__action-btn"
							onClick={onPlayers}
							title="玩家与邀请"
							aria-label={`玩家与邀请，${connectedCount} 人在线`}
						>
							<Users size={16} aria-hidden />
							玩家
							<span className="top-bar__badge">{connectedCount}</span>
						</button>
						<button
							type="button"
							className="top-bar__action-btn"
							onClick={onHelp}
							title="快捷键"
							aria-label="快捷键"
						>
							<CircleHelp size={16} aria-hidden />
							帮助
						</button>
						<button type="button" className="top-bar__action-btn" onClick={onSettings} title="设置" aria-label="设置">
							<Settings size={16} aria-hidden />
							设置
						</button>
						<button
							type="button"
							className="top-bar__action-btn top-bar__action-btn--danger"
							onClick={onLeave}
							title="离开房间"
							aria-label="离开房间"
						>
							<LogOut size={16} aria-hidden />
							离开
						</button>
					</>
				) : (
					<DropdownMenu.Root>
						<DropdownMenu.Trigger>
							<button type="button" className="top-bar__action-btn" title="更多操作" aria-label="更多操作">
								<MoreHorizontal size={16} aria-hidden />
								<span className="top-bar__btn-label">更多</span>
								<span className="top-bar__badge">{connectedCount}</span>
							</button>
						</DropdownMenu.Trigger>
						<DropdownMenu.Content align="end" size="1">
							<DropdownMenu.Item onSelect={() => onPlayers?.()} aria-label={`玩家与邀请，${connectedCount} 人在线`}>
								<Users size={14} aria-hidden />玩家与邀请 ({connectedCount})
							</DropdownMenu.Item>
							<DropdownMenu.Item onSelect={() => onHelp?.()}>
								<CircleHelp size={14} aria-hidden />快捷键
							</DropdownMenu.Item>
							<DropdownMenu.Item onSelect={onSettings}>
								<Settings size={14} aria-hidden />设置
							</DropdownMenu.Item>
							<DropdownMenu.Separator />
							<DropdownMenu.Item color="red" onSelect={onLeave}>
								<LogOut size={14} aria-hidden />离开房间
							</DropdownMenu.Item>
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				)}
			</div>
		</header>
	);
};

export default TopBar;
