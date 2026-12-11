/**
 * DMControlSidebarPanel - DM 控制面板（固定右栏，单列全高）
 *
 * 布局：
 * - 回合：当前回合 / 阶段 / 行动派系 / 就绪数常驻首屏
 * - 推进：下一派系 / 结算回合 / 开始下一回合，底栏常驻
 * - 派系：先攻顺序独立滚动，上下调整；长列表不撑出侧栏
 * - 阶段：派系行动 / 结算切换
 * - 结算：歼灭目标说明与结案按钮，危险操作需二次确认
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, FastForward, ArrowRight, Swords, Flag, Gavel } from "lucide-react";
import { Button, Flex, Text, Badge } from "@radix-ui/themes";

import { textureManager } from "@/renderer/systems/TextureManager";
import { useGameAction } from "@/hooks/useGameAction";
import {
	useGamePlayers,
	useGamePhase,
	useGameTurnCount,
	useGameActiveFaction,
	useGamePlayerId,
	useGameState,
} from "@/state/stores/gameStore";
import { GamePhase, eliminationWinner } from "@vt/data";
import { notify } from "@/ui/shared/Notification";
import "./fixed-sidebar-panels.css";

export const DMControlSidebarPanel: React.FC = () => {
	const { send } = useGameAction();

	const players = useGamePlayers();
	const phase = useGamePhase();
	const turnCount = useGameTurnCount();
	const activeFaction = useGameActiveFaction();
	const gameState = useGameState();
	const playerId = useGamePlayerId();
	const currentPlayer = playerId ? players[playerId] : undefined;
	const isHost = currentPlayer?.role === "HOST" || gameState?.ownerId === playerId;

	const activeFactionPlayers = Object.values(players).filter(
		(p) => p.faction === activeFaction && p.connected,
	);
	const totalCount = activeFactionPlayers.length;
	const readyCount = activeFactionPlayers.filter((p) => p.isReady).length;
	const allReady = totalCount > 0 && readyCount === totalCount;

	const prevAllReady = useRef(allReady);
	useEffect(() => {
		if (allReady && !prevAllReady.current) {
			notify.success("活跃派系全员就绪");
		}
		prevAllReady.current = allReady;
	}, [allReady]);

	/** 需要二次确认的破坏性操作：结算回合 / 一键结算 */
	const [confirming, setConfirming] = useState(false);

	const handleAdvanceTurn = useCallback(async () => {
		await send("edit:room", { action: "force_end_turn" });
	}, [send]);

	const handleMoveFaction = useCallback(async (index: number, direction: 1 | -1) => {
		const order = [...(gameState?.initiativeOrder ?? [])];
		const targetIndex = index + direction;
		if (targetIndex < 0 || targetIndex >= order.length) return;
		[order[index], order[targetIndex]] = [order[targetIndex], order[index]];
		await send("edit:faction:reorder", { initiativeOrder: order });
	}, [gameState, send]);

	const handleSetPhase = useCallback(async (next: GamePhase) => {
		await send("edit:room", { action: "set_phase", phase: next });
	}, [send]);

	const handleFinishBattle = useCallback(async () => {
		await send("edit:room", { action: "finish_battle" });
	}, [send]);

	if (!isHost) return null;
	if (gameState?.battleResult) {
		return (
			<div className="fsb-panel">
				<Text size="2">推演已结束。可在顶栏保存战局，或载入结案前的存档。</Text>
			</div>
		);
	}
	const candidate = gameState ? eliminationWinner(gameState.tokens) : undefined;

	const factions = gameState?.factions ?? {};
	const initiativeOrder = gameState?.initiativeOrder ?? [];
	const currentIdx = activeFaction ? initiativeOrder.indexOf(activeFaction) : -1;
	const isLastFaction = currentIdx >= 0 && currentIdx === initiativeOrder.length - 1;
	const currentDef = activeFaction ? factions[activeFaction] : undefined;
	const isActionPhase = phase === GamePhase.FACTION_ACTION;
	const phaseColor = phase === GamePhase.SETTLEMENT ? "#f59e0b" : "#4a9eff";
	const phaseLabel = isActionPhase ? "派系行动" : phase === GamePhase.SETTLEMENT ? "结算" : phase;

	const advanceLabel = isActionPhase
		? (isLastFaction ? "结算回合" : "下一派系")
		: `开始第 ${turnCount + 1} 回合`;
	const advanceNeedsConfirm = isActionPhase && isLastFaction;

	return (
		<div className="fsb-panel">
			<div className="fsb-title-row">
				<Badge color="gold" size="1">DM</Badge>
				<span className="fsb-title-row__title">控制面板</span>
			</div>

			<div className="fsb-sections">
				{/* 回合状态 */}
				<section className="fsb-section">
					<div className="fsb-section__head">
						回合
						<span className="fsb-section__head-spacer" />
						<span
							className="fsb-title-row__meta"
							style={{ color: phaseColor, fontWeight: 600 }}
						>
							{phaseLabel}
						</span>
					</div>
					<div className="fsb-section__body">
						<div className="fsb-row">
							<span className="fsb-num" style={{ fontSize: 18, fontWeight: 700, lineHeight: 1 }}>
								{turnCount}
							</span>
							<span className="fsb-title-row__meta">回合</span>
							<span className="fsb-title-row__spacer" />
							{isActionPhase && activeFaction && totalCount > 0 && (
								<span
									className="fsb-title-row__meta"
									style={{ color: allReady ? "#2ecc71" : "#8ba4c7" }}
								>
									{allReady ? "全员就绪" : `就绪 ${readyCount}/${totalCount}`}
								</span>
							)}
						</div>
						{currentDef && (
							<div className="fsb-row">
								<span
									style={{
										width: 12,
										height: 12,
										borderRadius: 3,
										background: currentDef.flagAssetId
											? `url(${textureManager.getTextureUrl(currentDef.flagAssetId)}) center/cover`
											: currentDef.color,
										flexShrink: 0,
									}}
								/>
								<Text size="1" weight="bold" style={{ color: "#cfe8ff" }}>{currentDef.name}</Text>
								<span className="fsb-title-row__meta">行动中</span>
							</div>
						)}
					</div>
				</section>

				{/* 派系先攻顺序：独立滚动 */}
				{initiativeOrder.length > 0 && (
					<section className="fsb-section">
						<div className="fsb-section__head">
							<Flag size={11} />
							先攻顺序
							<span className="fsb-section__head-spacer" />
							<span className="fsb-title-row__meta">{initiativeOrder.length}</span>
						</div>
						<div className="fsb-scroll fsb-scroll--section">
							<div className="fsb-section__body">
								{initiativeOrder.map((fid, idx) => {
									const def = factions[fid];
									const isActive = idx === currentIdx;
									const done = idx < currentIdx;
									return (
										<div
											key={fid}
											className="fsb-row"
											style={{
												padding: "3px 4px",
												borderRadius: 4,
												background: isActive ? "rgba(74, 158, 255, 0.12)" : "transparent",
												borderLeft: isActive ? "2px solid #4a9eff" : "2px solid transparent",
												opacity: done ? 0.45 : 1,
											}}
										>
											<span
												className="fsb-num"
												style={{ fontSize: 10, width: 14, textAlign: "center", flexShrink: 0 }}
											>
												{idx + 1}
											</span>
											<span
												style={{
													width: 10,
													height: 10,
													borderRadius: 2,
													flexShrink: 0,
													background: def?.flagAssetId
														? `url(${textureManager.getTextureUrl(def.flagAssetId)}) center/cover`
														: def?.color ?? "#888",
												}}
											/>
											<span
												style={{
													flex: 1,
													minWidth: 0,
													overflow: "hidden",
													textOverflow: "ellipsis",
													whiteSpace: "nowrap",
													fontSize: 11,
													color: isActive ? "#cfe8ff" : "#8ba4c7",
													fontWeight: isActive ? 700 : 400,
												}}
											>
												{def?.name ?? fid}
											</span>
											{isActive && <ArrowRight size={11} style={{ color: "#4a9eff", flexShrink: 0 }} />}
											<Flex direction="column" gap="0" style={{ flexShrink: 0 }}>
												<button
													type="button"
													onClick={() => handleMoveFaction(idx, -1)}
													disabled={idx === 0}
													aria-label="前移"
													style={{
														border: "none",
														background: "transparent",
														color: idx === 0 ? "#333" : "#6b8aaa",
														cursor: idx === 0 ? "default" : "pointer",
														padding: 0,
														lineHeight: 1,
														display: "flex",
													}}
												>
													<ChevronUp size={10} />
												</button>
												<button
													type="button"
													onClick={() => handleMoveFaction(idx, 1)}
													disabled={idx === initiativeOrder.length - 1}
													aria-label="后移"
													style={{
														border: "none",
														background: "transparent",
														color: idx === initiativeOrder.length - 1 ? "#333" : "#6b8aaa",
														cursor: idx === initiativeOrder.length - 1 ? "default" : "pointer",
														padding: 0,
														lineHeight: 1,
														display: "flex",
													}}
												>
													<ChevronDown size={10} />
												</button>
											</Flex>
										</div>
									);
								})}
							</div>
						</div>
					</section>
				)}

				{/* 阶段 */}
				<section className="fsb-section">
					<div className="fsb-section__head">阶段</div>
					<div className="fsb-section__body">
						<div className="fsb-row">
							<Button
								size="1"
								variant={isActionPhase ? "solid" : "soft"}
								onClick={() => handleSetPhase(GamePhase.FACTION_ACTION)}
								disabled={isActionPhase}
								style={{ flex: 1 }}
							>
								派系行动
							</Button>
							<Button
								size="1"
								variant={!isActionPhase ? "solid" : "soft"}
								color="amber"
								onClick={() => handleSetPhase(GamePhase.SETTLEMENT)}
								disabled={!isActionPhase}
								style={{ flex: 1 }}
							>
								结算
							</Button>
						</div>
					</div>
				</section>

				{/* 结算 */}
				<section className="fsb-section">
					<div className="fsb-section__head">
						<Gavel size={11} />
						结算
					</div>
					<div className="fsb-section__body">
						<span className="fsb-hint">歼灭目标：至少两方参战，消灭其他派系的全部舰船。</span>
						{candidate !== undefined && (
							<Button size="1" variant="solid" color="red" onClick={handleFinishBattle}>
								<Swords size={12} />
								{candidate === null ? "确认全灭平局" : `确认${factions[candidate]?.name ?? candidate}获胜`}
							</Button>
						)}
					</div>
				</section>
			</div>

			{/* 推进：常驻底栏；结算回合属破坏性操作，就地二次确认 */}
			<div className="fsb-footer fsb-footer--stack">
				{confirming ? (
					<>
						<span className="fsb-hint fsb-danger">结算本回合并推进到下一回合？</span>
						<div className="fsb-row">
							<Button size="1" variant="soft" color="gray" onClick={() => setConfirming(false)} style={{ flex: 1 }}>
								取消
							</Button>
							<Button
								size="1"
								variant="solid"
								color="red"
								style={{ flex: 1 }}
								onClick={() => {
									setConfirming(false);
									void handleAdvanceTurn();
								}}
							>
								确认结算
							</Button>
						</div>
					</>
				) : (
					<>
						<Button
							size="2"
							variant="solid"
							color={advanceNeedsConfirm ? "red" : "blue"}
							onClick={() => (advanceNeedsConfirm ? setConfirming(true) : void handleAdvanceTurn())}
							disabled={!initiativeOrder.length}
							style={{ width: "100%", fontWeight: 600 }}
						>
							<FastForward size={14} />
							{advanceLabel}
						</Button>
						<span className="fsb-hint">
							{initiativeOrder.length === 0
								? "先生成派系与先攻顺序"
								: isActionPhase
									? "推进后由下一派系行动"
									: "开始新回合并回到首个派系"}
						</span>
					</>
				)}
			</div>
		</div>
	);
};

export default DMControlSidebarPanel;
