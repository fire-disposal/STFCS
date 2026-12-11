/**
 * 舰船信息面板
 *
 * 列顺序按查看优先级：身份与状态 | 船体 | 辐能 | 六象限护甲 | 坐标
 * 关键数字放大，次要信息（余量、辐散、逐象限数值）弱化或折叠。
 */

import React, { useCallback, useMemo, useState } from "react";
import { Anchor, Zap, AlertTriangle, Edit2, Check, X, Copy, Wind, Info } from "lucide-react";
import { getFactionColor } from "@/utils/factionColor";
import { Badge, Box, Flex, IconButton, Text, TextField, Tooltip } from "@radix-ui/themes";
import { useSelectedShip } from "@/hooks/useSelectedShip";
import { useGameAction } from "@/hooks/useGameAction";
import { useGamePlayerId, useGamePlayers } from "@/state/stores/gameStore";
import "./battle-panel-row.css";
import "./ship-info-panel.css";

const QUADRANT_NAMES = ["前", "右前", "右后", "后", "左后", "左前"];

/** 六宫格位置：上排 右前 | 前 | 左前，下排 右后 | 后 | 左后 */
const QUADRANT_POS: Array<{ left: number; top: number }> = [
	{ left: 33, top: 3 },
	{ left: 33, top: 27 },
	{ left: 33, top: 51 },
	{ left: 33, top: 75 },
	{ left: 3, top: 51 },
	{ left: 63, top: 51 },
];

function armorColor(percent: number): string {
	if (percent <= 0) return "rgba(139, 0, 0, 0.35)";
	if (percent < 0.25) return "#8b0000";
	if (percent < 0.5) return "#e74c3c";
	if (percent < 0.8) return "#c9a227";
	return "#2ecc71";
}

const hex = (num: number) => `#${num.toString(16).padStart(6, "0")}`;

/** ownerId → 玩家昵称；没有对应玩家时返回派系名或空。 */
function useOwnerLabel(ownerId: string | undefined, faction: string | undefined): string | null {
	const players = useGamePlayers();
	if (ownerId) {
		const name = players[ownerId]?.nickname;
		if (name) return name;
	}
	return faction ?? null;
}

export interface ShipInfoPanelProps {
	canControl?: boolean;
}

export const ShipInfoPanel: React.FC<ShipInfoPanelProps> = () => {
	const ship = useSelectedShip();
	const { send, isAvailable } = useGameAction();
	const playerId = useGamePlayerId();
	const ownerLabel = useOwnerLabel(ship?.runtime?.ownerId, ship?.runtime?.faction);

	const [editing, setEditing] = useState(false);
	const [draftName, setDraftName] = useState("");
	const [copied, setCopied] = useState(false);
	const [saving, setSaving] = useState(false);

	const runtime = ship?.runtime;
	const hasShip = Boolean(runtime);

	const displayName = runtime?.displayName ?? ship?.metadata?.name ?? ship?.$id.slice(-6) ?? "未选择";
	const faction = runtime?.faction ?? null;
	const factionHex = hex(getFactionColor(faction ?? undefined));

	const hull = Math.round(runtime?.hull ?? 0);
	const hullMax = Math.round(ship?.spec.maxHitPoints ?? 100);
	const hullPct = hullMax > 0 ? Math.max(0, Math.min(100, (hull / hullMax) * 100)) : 0;

	const fluxSoft = Math.round(runtime?.fluxSoft ?? 0);
	const fluxHard = Math.round(runtime?.fluxHard ?? 0);
	const fluxTotal = fluxSoft + fluxHard;
	const fluxMax = Math.round(ship?.spec.fluxCapacity ?? 100);
	const fluxDiss = Math.round(ship?.spec.fluxDissipation ?? 0);
	const pct = (v: number) => (fluxMax > 0 ? Math.max(0, Math.min(100, (v / fluxMax) * 100)) : 0);

	const overloaded = runtime?.overloaded ?? false;
	const venting = runtime?.venting ?? false;
	const shieldActive = runtime?.shield?.active ?? false;
	const shieldArc = ship?.spec.shield?.arc;
	const destroyed = runtime?.destroyed ?? false;
	const hasMoved = runtime?.movement?.currentPhase === "DONE" || runtime?.movement?.hasMoved;
	const hasFired = runtime?.hasFired ?? false;

	const armor = runtime?.armor ?? [];
	const armorMax = ship?.spec.armorMaxPerQuadrant ?? 1;
	const armorTotal = useMemo(() => armor.reduce((sum, v) => sum + Math.max(0, v), 0), [armor]);
	const armorTotalMax = armorMax * 6;

	const headingDeg = Math.round(runtime?.heading ?? 0);
	const posX = Math.round(runtime?.position?.x ?? 0);
	const posY = Math.round(runtime?.position?.y ?? 0);

	const canRename = hasShip && Boolean(playerId) && runtime?.ownerId === playerId && !destroyed;

	const startEdit = useCallback(() => {
		if (!ship?.runtime || !canRename) return;
		setDraftName(ship.runtime.displayName ?? ship.metadata?.name ?? "");
		setEditing(true);
	}, [ship, canRename]);

	const saveName = useCallback(async () => {
		if (!ship || !draftName.trim() || saving) return;
		setSaving(true);
		try {
			await send("edit:token", { action: "rename", tokenId: ship.$id, displayName: draftName.trim() });
			setEditing(false);
			setDraftName("");
		} catch {
			// 错误已由 useGameAction 中的 notify.error 处理
		} finally {
			setSaving(false);
		}
	}, [ship, draftName, saving, send]);

	const copyCoords = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(`${headingDeg},${posX},${posY}`);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1500);
		} catch {
			// 剪贴板不可用时无可用降级，忽略
		}
	}, [headingDeg, posX, posY]);

	if (!hasShip || !ship) {
		return (
			<Box className="battle-row battle-row--empty">
				<Info size={16} style={{ color: "#4a6a8a" }} />
				<Text size="2" color="gray">未选择舰船</Text>
				<Text size="1" color="gray">在地图上点击舰船查看名称、船体、辐能与护甲</Text>
			</Box>
		);
	}

	const hullTone = hullPct <= 25 ? "danger" : hullPct <= 50 ? "warn" : null;
	const hullFill = hullPct <= 25 ? "si-bar__fill--hull-low" : hullPct <= 50 ? "si-bar__fill--hull-mid" : "si-bar__fill--hull";

	return (
		<Box className="battle-row">
			{/* 列 1：身份与状态 */}
			<Box className="battle-col" style={{ flex: 1.2, minWidth: 148 }}>
				<Box className="battle-col__header">
					<Flex align="center" gap="1" style={{ minWidth: 0 }}>
						<Box className="si-id__dot" style={{ background: factionHex, boxShadow: `0 0 8px ${factionHex}` }} />
						<Text size="1" weight="bold" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
							{displayName}
						</Text>
					</Flex>
					{canRename && !editing && (
						<Tooltip content="改名">
							<IconButton size="1" variant="ghost" onClick={startEdit} aria-label="重命名舰船" style={{ marginLeft: "auto" }}>
								<Edit2 size={12} />
							</IconButton>
						</Tooltip>
					)}
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "stretch", padding: "6px 8px" }}>
					{editing ? (
						<Flex className="si-id" direction="column" gap="1">
							<TextField.Root
								size="1"
								autoFocus
								value={draftName}
								placeholder="舰船名称"
								onChange={(e) => setDraftName(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter") void saveName();
									if (e.key === "Escape") { setEditing(false); setDraftName(""); }
								}}
							/>
							<Flex gap="1">
								<IconButton size="1" variant="soft" color="green" onClick={() => void saveName()} disabled={!draftName.trim() || saving} aria-label="保存名称">
									<Check size={12} />
								</IconButton>
								<IconButton size="1" variant="soft" color="gray" onClick={() => { setEditing(false); setDraftName(""); }} aria-label="取消改名">
									<X size={12} />
								</IconButton>
							</Flex>
						</Flex>
					) : (
						<Box className="si-id">
							<Box className="si-id__meta">
								<span>{ship.spec.size}</span>
								<span>{ship.spec.class}</span>
							</Box>
							<Box className="si-id__meta">
								<span>
									派系 <b>{faction ?? "未知"}</b>
								</span>
								<span>
									归属 <b>{ownerLabel ?? "无"}</b>
								</span>
							</Box>
							<Box className="si-status-bar">
								{destroyed && (
									<span className="si-badge si-badge--destroyed">
										<AlertTriangle size={10} /> 已摧毁
									</span>
								)}
								{overloaded && (
									<span className="si-badge si-badge--overload">
										<AlertTriangle size={10} /> 过载
									</span>
								)}
								{venting && (
									<span className="si-badge si-badge--vent">
										<Wind size={10} /> 排散中
									</span>
								)}
								{shieldActive && (
									<span className="si-badge si-badge--shield">
										护盾 {shieldArc && shieldArc < 360 ? `${shieldArc}°` : "全向"}
									</span>
								)}
								{!destroyed && !overloaded && !venting && !shieldActive && (
									<span className="si-hint">护盾关闭，武器可用</span>
								)}
							</Box>
							<Text className="si-hint">
								{destroyed
									? "无法行动，等待结算"
									: `${hasMoved ? "已移动" : "未移动"}，${hasFired ? "已开火" : "未开火"}`}
							</Text>
						</Box>
					)}
				</Box>
			</Box>

			<Box className="battle-divider" />

			{/* 列 2：船体 */}
			<Box className="battle-col" style={{ flex: 1, minWidth: 128 }}>
				<Box className="battle-col__header">
					<Anchor size={12} style={{ color: "#2ecc71" }} />
					<Text size="1" weight="bold">船体</Text>
					{hullTone && (
						<Badge size="1" color={hullTone === "danger" ? "red" : "amber"} variant="soft" style={{ marginLeft: "auto" }}>
							{hullTone === "danger" ? "危急" : "受损"}
						</Badge>
					)}
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "stretch", padding: "6px 8px" }}>
					<Box className="si-block">
						<Box className="si-block__head">
							<span className={`si-block__value ${hullTone === "danger" ? "si-block__value--danger" : hullTone === "warn" ? "si-block__value--warn" : ""}`}>
								{hull}
								<small> / {hullMax}</small>
							</span>
							<Text size="1" color="gray">{hullPct.toFixed(0)}%</Text>
						</Box>
						<Box className="si-bar" role="progressbar" aria-valuemin={0} aria-valuemax={hullMax} aria-valuenow={hull} aria-label="船体">
							<Box className={`si-bar__fill ${hullFill}`} style={{ width: `${hullPct}%` }} />
						</Box>
						<Text className="si-block__sub">
							{destroyed ? "船体归零，舰船损毁" : hullTone === "danger" ? `仅剩 ${hull}，再受击可能摧毁` : `距摧毁 ${hull}`}
						</Text>
					</Box>
				</Box>
			</Box>

			<Box className="battle-divider" />

			{/* 列 3：辐能 */}
			<Box className="battle-col" style={{ flex: 1.3, minWidth: 150 }}>
				<Box className="battle-col__header">
					<Zap size={12} style={{ color: overloaded ? "#e74c3c" : "#ffaa00" }} />
					<Text size="1" weight="bold">辐能</Text>
					{overloaded && (
						<Badge size="1" color="red" style={{ marginLeft: "auto" }}>
							<AlertTriangle size={9} /> 过载
						</Badge>
					)}
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "stretch", padding: "6px 8px" }}>
					<Box className="si-block">
						<Box className="si-block__head">
							<span className={`si-block__value ${overloaded ? "si-block__value--danger" : pct(fluxTotal) >= 80 ? "si-block__value--warn" : ""}`}>
								{fluxTotal}
								<small> / {fluxMax}</small>
							</span>
							<Text size="1" color={overloaded ? "red" : "gray"}>{pct(fluxTotal).toFixed(0)}%</Text>
						</Box>
						<Box
							className="si-bar"
							role="progressbar"
							aria-valuemin={0}
							aria-valuemax={fluxMax}
							aria-valuenow={fluxTotal}
							aria-label="辐能"
						>
							<Box className="si-bar__fill si-bar__fill--soft" style={{ width: `${pct(fluxSoft)}%` }} />
							<Box className="si-bar__fill si-bar__fill--hard" style={{ left: `${pct(fluxSoft)}%`, width: `${pct(fluxHard)}%` }} />
							{overloaded && <Box className="si-bar__overload" />}
						</Box>
						<Box className="si-legend">
							<span><i style={{ background: "#6ab4ff" }} />软 {fluxSoft}</span>
							<span><i style={{ background: "#ff6f8f" }} />硬 {fluxHard}</span>
							{fluxTotal < fluxMax && <span style={{ marginLeft: "auto" }}>余 {fluxMax - fluxTotal}</span>}
						</Box>
						<Text className="si-block__sub">
							{overloaded
								? "过载：护盾强制关闭，下次重置前不再开启"
								: `辐散 ${fluxDiss}/回合肥${fluxHard > 0 ? "，硬辐能仅护盾关闭时散失" : ""}`}
						</Text>
					</Box>
				</Box>
			</Box>

			<Box className="battle-divider" />

			{/* 列 4：护甲 */}
			<Box className="battle-col" style={{ flex: 1, minWidth: 116 }}>
				<Box className="battle-col__header">
					<Text size="1" weight="bold">护甲</Text>
					<Text size="1" color="gray" style={{ marginLeft: "auto" }}>{armorTotal}/{armorTotalMax}</Text>
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "center", padding: "4px 6px" }}>
					{armor.length === 6 ? (
						<>
							<Box className="si-armor">
								<Box className="si-armor__hex" role="group" aria-label="六象限护甲">
									{armor.map((val, idx) => {
										const ratio = armorMax > 0 ? val / armorMax : 0;
										return (
											<Tooltip key={idx} content={`${QUADRANT_NAMES[idx]} ${val}/${armorMax}`}>
												<Box
													className={`si-armor__cell ${val <= 0 ? "si-armor__cell--empty" : ""} ${val > 0 && ratio < 0.25 ? "si-armor__cell--low" : ""}`}
													style={{
														left: QUADRANT_POS[idx].left,
														top: QUADRANT_POS[idx].top,
														background: armorColor(ratio),
													}}
													aria-label={`${QUADRANT_NAMES[idx]}护甲 ${val}`}
												>
													{val}
												</Box>
											</Tooltip>
										);
									})}
									<span className="si-armor__center">船首<br />朝上</span>
								</Box>
							</Box>
							<Box className="si-armor__legend">
								<span><i style={{ background: "#2ecc71" }} />完好</span>
								<span><i style={{ background: "#c9a227" }} />受损</span>
								<span><i style={{ background: "#8b0000" }} />击穿</span>
							</Box>
							<details className="si-details">
								<summary>逐象限数值</summary>
								<Box className="si-details__list">
									{QUADRANT_NAMES.map((name, idx) => (
										<span key={name}>{name} {armor[idx] ?? 0}</span>
									))}
								</Box>
							</details>
						</>
					) : (
						<Text size="1" color="gray">无护甲数据</Text>
					)}
				</Box>
			</Box>

			<Box className="battle-divider" />

			{/* 列 5：坐标 */}
			<Box className="battle-col" style={{ flex: 0.85, minWidth: 96 }}>
				<Box className="battle-col__header">
					<Text size="1" weight="bold">位置</Text>
					{!isAvailable() && <Text size="1" color="gray" style={{ marginLeft: "auto" }}>离线</Text>}
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "stretch", padding: "6px 8px" }}>
					<Box className="si-coord">
						<Box className="si-coord__row"><span>朝向</span><span>{headingDeg}°</span></Box>
						<Box className="si-coord__row"><span>X</span><span>{posX}</span></Box>
						<Box className="si-coord__row"><span>Y</span><span>{posY}</span></Box>
						<Box className="si-coord__actions">
							<Tooltip content={copied ? "已复制" : "复制朝向与坐标"}>
								<IconButton size="1" variant="ghost" onClick={() => void copyCoords()} aria-label="复制坐标">
									{copied ? <Check size={12} style={{ color: "#2ecc71" }} /> : <Copy size={12} />}
								</IconButton>
							</Tooltip>
						</Box>
					</Box>
				</Box>
			</Box>
		</Box>
	);
};

export default ShipInfoPanel;
