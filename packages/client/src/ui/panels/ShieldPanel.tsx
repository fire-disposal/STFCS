/**
 * 护盾面板：开关 | 朝向 | 辐能 | 承伤
 *
 * 规则摘要（与 server/core/engine 对齐）：
 * - 护盾拦截攻击，伤害转为硬辐能，硬辐能 = 护盾伤害 × efficiency
 * - 回合末护盾开启：软辐能 +upkeep；关闭时软硬辐能按辐散量下降
 * - 辐能达到容量 → 过载，护盾被强制关闭且当回合不能再开
 * - 过载中不能开关护盾、不能转动方向；过热排散（vent）清空辐能并立即解除过载
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Shield, Zap, AlertTriangle, Wind, Check, CheckCircle2, Lock } from "lucide-react";
import { Button, Flex, Box, Text, Badge, TextField, Tooltip } from "@radix-ui/themes";
import { useGameAction } from "@/hooks/useGameAction";
import { useUIStore } from "@/state/stores/uiStore";
import { useSelectedShip } from "@/hooks/useSelectedShip";
import { getShipGateReason } from "@/hooks/useShipControl";
import { useGamePlayerId } from "@/state/stores/gameStore";
import { DamageType, GAME_RULES } from "@vt/data";
import "./battle-panel-row.css";
import "./shield-panel.css";

const DAMAGE_TYPE_INFO: Record<DamageType, { label: string; color: string; multiplier: number }> = {
	KINETIC: { label: "动能", color: "#ff6f8f", multiplier: GAME_RULES.combat.damageModifiers.KINETIC?.shieldMultiplier ?? 2.0 },
	HIGH_EXPLOSIVE: { label: "高爆", color: "#ffaa00", multiplier: GAME_RULES.combat.damageModifiers.HIGH_EXPLOSIVE?.shieldMultiplier ?? 0.5 },
	ENERGY: { label: "能量", color: "#6ab4ff", multiplier: GAME_RULES.combat.damageModifiers.ENERGY?.shieldMultiplier ?? 1.0 },
	FRAGMENTATION: { label: "破片", color: "#8b8b8b", multiplier: GAME_RULES.combat.damageModifiers.FRAGMENTATION?.shieldMultiplier ?? 0.25 },
};

const DIRECTION_STEP = 15;

/** 罗盘刻度：每 15° 一条，每 45° 加长，标注 0/90/180/270。 */
const COMPASS_TICKS = Array.from({ length: 24 }, (_, i) => i * DIRECTION_STEP);
const COMPASS_LABELS: Array<{ deg: number; text: string }> = [
	{ deg: 0, text: "前" },
	{ deg: 90, text: "右" },
	{ deg: 180, text: "后" },
	{ deg: 270, text: "左" },
];

const normalize = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

/** 顺时针旋转 0°=前、90°=右，箭头描边在 SVG 中以 -(deg-90) 旋转。 */
function compassPoint(r: number, deg: number) {
	const rad = (deg * Math.PI) / 180;
	return { x: 50 + r * Math.sin(rad), y: 50 - r * Math.cos(rad) };
}

export interface ShieldPanelProps {
	canControl?: boolean;
}

type Feedback = { kind: "ok" | "error"; text: string } | null;

export const ShieldPanel: React.FC<ShieldPanelProps> = ({ canControl = true }) => {
	const { isAvailable, sendShieldToggle, sendShieldRotate, sendVent } = useGameAction();
	const { setShieldDirectionPreview } = useUIStore();
	const playerId = useGamePlayerId();

	const ship = useSelectedShip();
	const runtime = ship?.runtime;
	const hasShip = Boolean(runtime);
	const shieldSpec = ship?.spec.shield ?? null;
	const shieldRuntime = runtime?.shield ?? null;
	const hasShield = Boolean(hasShip && shieldSpec);

	const active = shieldRuntime?.active ?? false;
	const storedDirection = normalize(shieldRuntime?.direction ?? 0);
	const arc = shieldSpec?.arc ?? 360;
	const efficiency = shieldSpec?.efficiency ?? 1.0;
	const upkeep = shieldSpec?.upkeep ?? 0;
	const fixed = shieldSpec?.fixed ?? false;
	const isOmni = arc >= 360;

	const overloaded = runtime?.overloaded ?? false;
	const venting = runtime?.venting ?? false;
	const hasFired = runtime?.hasFired ?? false;
	const destroyed = runtime?.destroyed ?? false;

	const fluxSoft = Math.round(runtime?.fluxSoft ?? 0);
	const fluxHard = Math.round(runtime?.fluxHard ?? 0);
	const fluxTotal = fluxSoft + fluxHard;
	const fluxCap = Math.round(ship?.spec.fluxCapacity ?? 100);
	const fluxLeft = Math.max(0, fluxCap - fluxTotal);
	const dissipation = Math.round(ship?.spec.fluxDissipation ?? 0);

	/* ---------- 门禁 ---------- */
	const gateReason = useMemo(() => {
		if (!hasShip) return null;
		const reason = getShipGateReason(ship, {
			panelCanControl: canControl,
			available: isAvailable(),
			extraChecks: [{ ok: !destroyed, reason: "舰船已摧毁" }],
		});
		return reason;
	}, [hasShip, ship, playerId, canControl, isAvailable, destroyed]);
	const baseAllowed = gateReason === null;

	const toggleLock = !hasShield
		? "未装备护盾"
		: overloaded
			? "过载中，护盾被强制关闭，本回合无法开启或关闭"
			: !active && venting
				? "排散中，本回合无法开启"
				: null;
	const rotateLock = !hasShield
		? "未装备护盾"
		: fixed
			? "固定护盾，方向不可调整"
			: isOmni
				? "全向护盾，无需调整方向"
				: !active
					? "开启护盾后才能调整方向"
					: overloaded
						? "过载中，无法调整方向"
						: null;
	const canToggle = baseAllowed && toggleLock === null;
	const canRotate = baseAllowed && rotateLock === null;
	const ventLock = !baseAllowed
		? null
		: venting
			? "本回合已排散"
			: hasFired
				? "已开火，本回合不能再排散"
				: fluxTotal === 0
					? "辐能已清空"
					: null;
	const canVent = baseAllowed && ventLock === null;

	/* ---------- 状态 ---------- */
	const [draftDir, setDraftDir] = useState(storedDirection);
	const [damageInput, setDamageInput] = useState(100);
	const [feedback, setFeedback] = useState<Feedback>(null);
	const [busy, setBusy] = useState<"toggle" | "rotate" | "vent" | null>(null);
	const feedbackTimer = useRef<number | null>(null);

	useEffect(() => {
		setDraftDir(storedDirection);
		setShieldDirectionPreview(ship?.$id ?? "", undefined);
	}, [storedDirection, ship?.$id, setShieldDirectionPreview]);

	useEffect(() => () => setShieldDirectionPreview(ship?.$id ?? "", undefined), [ship?.$id, setShieldDirectionPreview]);

	useEffect(() => () => {
		if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
	}, []);

	const flash = useCallback((kind: "ok" | "error", text: string) => {
		setFeedback({ kind, text });
		if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
		feedbackTimer.current = window.setTimeout(() => setFeedback(null), kind === "ok" ? 4000 : 6000);
	}, []);

	const pending = hasShield && !isOmni && !fixed && draftDir !== storedDirection;
	const delta = pending ? ((draftDir - storedDirection + 540) % 360) - 180 : 0;

	const handlePreview = (next: number) => {
		const dir = normalize(next);
		setDraftDir(dir);
		if (ship?.$id) setShieldDirectionPreview(ship.$id, dir);
	};

	const handleToggle = async () => {
		if (!canToggle || busy || !ship) return;
		const next = !active;
		setBusy("toggle");
		const ok = await sendShieldToggle(ship.$id, next);
		setBusy(null);
		flash(ok ? "ok" : "error", ok ? `护盾已${next ? "开启" : "关闭"}` : "护盾切换未生效，原因见提示");
	};

	const handleConfirmRotate = async () => {
		if (!canRotate || !pending || busy || !ship) return;
		setBusy("rotate");
		const ok = await sendShieldRotate(ship.$id, draftDir);
		setBusy(null);
		if (ok) {
			setShieldDirectionPreview(ship.$id, undefined);
			flash("ok", `护盾朝向 ${draftDir}°`);
		} else {
			flash("error", "朝向调整未生效，原因见提示");
		}
	};

	const handleVent = async () => {
		if (!canVent || busy || !ship) return;
		setBusy("vent");
		const ok = await sendVent(ship.$id);
		setBusy(null);
		flash(ok ? "ok" : "error", ok ? "已排散全部辐能，护盾关闭" : "排散未生效，原因见提示");
	};

	/* ---------- 回合末辐能预估 ---------- */
	const projection = useMemo(() => {
		const softDiss = Math.min(fluxSoft, dissipation);
		const hardDiss = active ? 0 : Math.min(fluxHard, dissipation);
		const softChange = (active ? upkeep : 0) - softDiss;
		const total = Math.max(0, fluxSoft + softChange) + Math.max(0, fluxHard - hardDiss);
		return {
			total,
			willOverload: total >= fluxCap && !overloaded,
			upkeep,
			softChange,
			hardDiss,
		};
	}, [fluxSoft, fluxHard, dissipation, active, upkeep, fluxCap, overloaded]);

	const damageRows = useMemo(() => {
		return (Object.keys(DAMAGE_TYPE_INFO) as DamageType[]).map((type) => {
			const info = DAMAGE_TYPE_INFO[type];
			const maxDamage = fluxLeft / (info.multiplier * efficiency);
			return { type, info, maxDamage: Math.floor(maxDamage) };
		});
	}, [fluxLeft, efficiency]);

	/* ---------- 空态 ---------- */
	if (!hasShip) {
		return (
			<Box className="battle-row battle-row--empty">
				<Shield size={16} style={{ color: "#4a6a8a" }} />
				<Text size="2" color="gray">未选择舰船</Text>
			</Box>
		);
	}

	if (!hasShield) {
		return (
			<Box className="battle-row battle-row--empty">
				<Shield size={16} style={{ color: "#4a6a8a" }} />
				<Text size="2" color="gray">该舰船未装备护盾</Text>
				<Text size="1" color="gray">攻击只会由船体与护甲结算</Text>
			</Box>
		);
	}

	const fluxPct = (n: number) => (fluxCap > 0 ? Math.min(100, (n / fluxCap) * 100) : 0);
	const projectStart = Math.min(fluxPct(fluxTotal), fluxPct(projection.total));

	return (
		<Box className="battle-row">
			{/* 列 1：开关 */}
			<Box className="battle-col" style={{ flex: 0.9, minWidth: 116, maxWidth: 160 }}>
				<Box className="battle-col__header">
					<Shield size={12} style={{ color: active ? "#4a9eff" : "#6b8aaa" }} />
					<Text size="1" weight="bold">护盾</Text>
					<Badge size="1" color={active ? "blue" : "gray"} variant="soft" style={{ marginLeft: "auto" }}>
						{isOmni ? "全向" : `${arc}°`}
					</Badge>
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "stretch", padding: "6px 6px" }}>
					<Box className="mp-actions-col">
						<button
							type="button"
							className="mp-shield-power"
							aria-pressed={active}
							disabled={!canToggle || busy !== null}
							onClick={handleToggle}
							title={toggleLock ?? (active ? "点击关闭护盾" : "点击开启护盾")}
						>
							<Shield size={20} style={{ color: active ? "#4a9eff" : "#6b8aaa", flexShrink: 0 }} />
							<Box className="mp-shield-power__state">
								<strong style={{ color: active ? "#e6f2ff" : "#8ba4c7" }}>
									{busy === "toggle" ? "提交中" : active ? "已开启" : "已关闭"}
								</strong>
								<span>{active ? (isOmni ? `每回合 +${upkeep} 软辐能` : `${storedDirection}° 定向`) : "不消耗辐能"}</span>
							</Box>
						</button>

						{!baseAllowed && gateReason ? (
							<Box className={`mp-gate ${gateReason === "舰船已摧毁" || gateReason === "未连接房间" ? "mp-gate--hard" : ""}`} role="status">
								<Lock size={11} style={{ flexShrink: 0, marginTop: 1 }} />
								<Text size="1" style={{ color: "inherit" }}>{gateReason}</Text>
							</Box>
						) : toggleLock ? (
							<Box className="mp-shield-lock" role="status">
								<Lock size={11} style={{ flexShrink: 0 }} />
								<Text size="1" style={{ color: "inherit" }}>{toggleLock}</Text>
							</Box>
						) : ventLock && !active ? (
							<Text className="mp-hint">{ventLock}</Text>
						) : (
							<Text className="mp-hint">开启后承受伤害，改为硬辐能{upkeep > 0 ? `，每回合维持 +${upkeep}` : ""}</Text>
						)}

						<Tooltip content={ventLock ?? "立即清空全部辐能，本回合护盾关闭，过载即刻解除"}>
							<Box>
								<Button
									size="1"
									variant={venting ? "solid" : "soft"}
									color="purple"
									onClick={handleVent}
									disabled={!canVent || busy !== null}
									style={{ width: "100%" }}
								>
									<Wind size={12} /> {busy === "vent" ? "排散中" : "排散辐能"}
								</Button>
							</Box>
						</Tooltip>
						{ventLock && (
							<Text className="mp-hint">{ventLock}</Text>
						)}
					</Box>
				</Box>
			</Box>

			<Box className="battle-divider" />

			{/* 列 2：朝向 */}
			<Box className="battle-col" style={{ flex: 1, minWidth: 148 }}>
				<Box className="battle-col__header">
					<Text size="1" weight="bold">朝向</Text>
					{(fixed || isOmni) && <Badge size="1" color="gray" variant="soft" style={{ marginLeft: "auto" }}>{fixed ? "固定" : "全向"}</Badge>}
					{pending && <Badge size="1" color="amber" style={{ marginLeft: "auto" }}>待确认</Badge>}
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "stretch", padding: "6px 6px" }}>
					<Flex gap="6px" align="start">
						<Compass
							direction={draftDir}
							arc={arc}
							active={active && !fixed}
							interactive={canRotate}
							onChange={handlePreview}
						/>
						<Box className="mp-dir-controls">
							<Box className="mp-dir-readout">
								<strong>{isOmni ? "全向" : draftDir}</strong>
								{!isOmni && <span>°</span>}
							</Box>
							{pending ? (
								<Text className="mp-dir-delta" aria-live="polite">
									{delta >= 0 ? "顺时针" : "逆时针"} {Math.abs(delta)}°
								</Text>
							) : !isOmni && !fixed ? (
								<Text className="mp-hint">当前 {storedDirection}°</Text>
							) : null}

							{!fixed && !isOmni ? (
								<>
									<Box className="mp-step-btns">
										{[-90, -45, -DIRECTION_STEP].map((d) => (
											<Button
												key={d}
												size="1"
												variant="soft"
												color="gray"
												disabled={!canRotate}
												onClick={() => handlePreview(draftDir + d)}
												aria-label={`逆时针 ${Math.abs(d)} 度`}
											>
												{`-${Math.abs(d)}°`}
											</Button>
										))}
									</Box>
									<Box className="mp-step-btns">
										{[DIRECTION_STEP, 45, 90].map((d) => (
											<Button
												key={d}
												size="1"
												variant="soft"
												color="gray"
												disabled={!canRotate}
												onClick={() => handlePreview(draftDir + d)}
												aria-label={`顺时针 ${d} 度`}
											>
												{`+${d}°`}
											</Button>
										))}
									</Box>
									<input
										className="mp-slider"
										type="range"
										min={0}
										max={360 - DIRECTION_STEP}
										step={DIRECTION_STEP}
										value={draftDir - (draftDir % DIRECTION_STEP)}
										onChange={(e) => handlePreview(Number(e.target.value))}
										disabled={!canRotate}
										aria-label="护盾朝向滑块"
									/>
									<input
										className="mp-input"
										type="text"
										inputMode="numeric"
										pattern="[0-9]*"
										value={String(draftDir)}
										aria-label="护盾朝向（度）"
										disabled={!canRotate}
										onChange={(e) => {
											const v = Number(e.target.value);
											if (e.target.value.trim() !== "" && Number.isFinite(v) && v >= 0 && v <= 360) handlePreview(v);
										}}
																		onKeyDown={(e) => { if (e.key === "Enter") void handleConfirmRotate(); }}
									/>
									{pending && canRotate && (
										<Button size="1" variant="solid" color="green" onClick={handleConfirmRotate} disabled={busy !== null}>
											<Check size={12} /> 确认朝向
										</Button>
									)}
									{rotateLock && (
										<Text className="mp-hint mp-hint--warn">{rotateLock}</Text>
									)}
								</>
							) : (
								<Text className="mp-hint">{fixed ? "护盾固定在船首方向" : `覆盖 ${arc}° 全向，无需选择方向`}</Text>
							)}
						</Box>
					</Flex>
					{feedback && (
						<Flex className={feedback.kind === "error" ? "mp-flash mp-flash--error" : "mp-flash"} gap="1" role="status" aria-live="polite" style={{ marginTop: "auto" }}>
							{feedback.kind === "ok" ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
							<Text size="1" style={{ color: "inherit" }}>{feedback.text}</Text>
						</Flex>
					)}
				</Box>
			</Box>

			<Box className="battle-divider" />

			{/* 列 3：辐能 */}
			<Box className="battle-col" style={{ flex: 1.2, minWidth: 168 }}>
				<Box className="battle-col__header">
					<Zap size={12} style={{ color: overloaded ? "#e74c3c" : "#ffaa00" }} />
					<Text size="1" weight="bold">辐能</Text>
					{overloaded && (
						<Badge size="1" color="red" style={{ marginLeft: "auto" }}>
							<AlertTriangle size={9} /> 过载
						</Badge>
					)}
					{venting && <Badge size="1" color="purple" variant="soft" style={{ marginLeft: "auto" }}>排散中</Badge>}
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "stretch", padding: "6px 6px" }}>
					<Box className="mp-flux">
						<Box className="mp-flux__head">
							<Text size="1" color="gray">当前</Text>
							<strong>{fluxTotal}/{fluxCap}</strong>
						</Box>
						<Box
							className="mp-flux__track"
							role="progressbar"
							aria-valuemin={0}
							aria-valuemax={fluxCap}
							aria-valuenow={fluxTotal}
							aria-label="辐能"
						>
							<Box className="mp-flux__soft" style={{ left: 0, width: `${fluxPct(fluxSoft)}%` }} />
							<Box className="mp-flux__hard" style={{ left: `${fluxPct(fluxSoft)}%`, width: `${fluxPct(fluxHard)}%` }} />
							{projection.total !== fluxTotal && (
								<Box
									className="mp-flux__projected"
									style={{ left: `${projectStart}%`, width: `${Math.abs(fluxPct(projection.total) - fluxPct(fluxTotal))}%` }}
									title="回合末预估"
								/>
							)}
							{overloaded && <Box className="mp-flux__overload" />}
						</Box>
						<Box className="mp-legend">
							<span><i style={{ background: "#6ab4ff" }} />软 {fluxSoft}</span>
							<span><i style={{ background: "#ff6f8f" }} />硬 {fluxHard}</span>
							<span><i style={{ background: "rgba(241, 196, 15, 0.8)" }} />回合末</span>
						</Box>

						<Box className="mp-stat-grid">
							<Box className="mp-stat"><span>容量</span><span>{fluxCap}</span></Box>
							<Box className="mp-stat"><span>余量</span><span style={{ color: fluxLeft < fluxCap * 0.2 ? "#ff8a8a" : undefined }}>{fluxLeft}</span></Box>
							<Box className="mp-stat"><span>辐散</span><span>{dissipation}/回合</span></Box>
							<Box className="mp-stat"><span>效率</span><span>{efficiency.toFixed(1)}</span></Box>
						</Box>

						{overloaded ? (
							<Box className="mp-gate mp-gate--hard" role="status">
								<AlertTriangle size={11} style={{ flexShrink: 0, marginTop: 1 }} />
								<Box>
									<Text size="1" style={{ color: "inherit", display: "block" }}>过载：护盾已强制关闭，本回合不能再开</Text>
									<Text size="1" style={{ color: "#ffb3b3", display: "block" }}>排散辐能可立即解除；否则回合末按辐散恢复</Text>
								</Box>
							</Box>
						) : active ? (
							<Text className="mp-hint">
								维持 {upkeep}／回合{projection.softChange < 0 ? `，软辐能净 ${projection.softChange}` : ""}
								{projection.willOverload ? "，回合末将过载" : `，回合末约 ${projection.total}`}
							</Text>
						) : (
							<Text className="mp-hint">
								关闭时按辐散下降{projection.willOverload ? "" : `，回合末约 ${projection.total}`}
							</Text>
						)}
						{fluxHard > 0 && !active && (
							<Text className="mp-hint">硬辐能共 {fluxHard}，护盾关闭时每回合最多散 {dissipation}</Text>
						)}
					</Box>
				</Box>
			</Box>

			<Box className="battle-divider" />

			{/* 列 4：承伤 */}
			<Box className="battle-col" style={{ flex: 1, minWidth: 132 }}>
				<Box className="battle-col__header">
					<Text size="1" weight="bold">承伤上限</Text>
					{!active && <Badge size="1" color="gray" variant="soft" style={{ marginLeft: "auto" }}>护盾关闭</Badge>}
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "stretch", padding: "6px 6px" }}>
					<Flex align="center" gap="2" className="mp-dmg-input">
						<Text size="1" color="gray">单发伤害</Text>
						<TextField.Root
							size="1"
							inputMode="numeric"
							value={String(damageInput)}
							onChange={(e) => {
								const raw = e.target.value.replace(/[^\d]/g, "");
								setDamageInput(raw === "" ? 0 : Math.max(1, Math.min(9999, Number(raw))));
							}}
							style={{ width: 56 }}
							aria-label="单发伤害"
						/>
					</Flex>
					<Box>
						{damageRows.map(({ type, info, maxDamage }) => {
							const hits = damageInput > 0 ? Math.floor(maxDamage / damageInput) : 0;
							return (
								<Box className={active ? "mp-dmg-row" : "mp-dmg-row mp-dmg--off"} key={type}>
									<span className="mp-dmg-row__dot" style={{ background: info.color }} />
									<Text size="1" color="gray">{info.label} ×{info.multiplier.toFixed(1)}</Text>
									<Text size="1" style={{ color: "#8ba4c7" }}>~{maxDamage}</Text>
									<span
										className="mp-dmg-row__hits"
										style={{ color: hits > 3 ? "#2ecc71" : hits > 1 ? "#f1c40f" : "#e74c3c" }}
									>
										{hits}击
									</span>
								</Box>
							);
						})}
					</Box>
					<Text className="mp-hint">按剩余辐能 {fluxLeft} 估算，为理论上限</Text>
					{!active && (
						<Text className="mp-dmg-note">护盾关闭，当前不会拦截任何伤害</Text>
					)}
				</Box>
			</Box>
		</Box>
	);
};

/** 罗盘：显示护盾覆盖弧与当前朝向；可交互时支持拖动、点击与方向键。 */
const Compass: React.FC<{
	direction: number;
	arc: number;
	active: boolean;
	interactive: boolean;
	onChange: (direction: number) => void;
}> = ({ direction, arc, active, interactive, onChange }) => {
	const [dragging, setDragging] = useState(false);
	const radius = 42;
	const half = arc / 2;
	const wedgeStart = compassPoint(radius, direction - half);
	const wedgeEnd = compassPoint(radius, direction + half);
	const wedgeSpan = arc >= 360 ? 360 : arc;
	const largeArc = wedgeSpan > 180 ? 1 : 0;
	const mid = compassPoint(radius - 6, direction);
	const stroke = active ? "#4a9eff" : "#6b8aaa";

	return (
		<Box
			className={`mp-compass ${interactive ? "mp-compass--interactive" : ""}`}
			role="slider"
			tabIndex={interactive ? 0 : -1}
			aria-label="护盾朝向"
			aria-valuemin={0}
			aria-valuemax={359}
			aria-valuenow={direction}
			aria-disabled={!interactive}
			onKeyDown={(e) => {
				if (!interactive) return;
				const map: Record<string, number> = {
					ArrowRight: DIRECTION_STEP,
					ArrowUp: DIRECTION_STEP,
					ArrowLeft: -DIRECTION_STEP,
					ArrowDown: -DIRECTION_STEP,
					PageUp: 45,
					PageDown: -45,
					Home: -direction,
					End: 180 - direction,
				};
				const step = map[e.key];
				if (step === undefined) return;
				e.preventDefault();
				onChange(direction + step);
			}}
			onPointerDown={(e) => {
				if (!interactive) return;
				e.currentTarget.setPointerCapture(e.pointerId);
				setDragging(true);
			}}
			onPointerMove={(e) => {
				if (!dragging || !interactive) return;
				const rect = e.currentTarget.getBoundingClientRect();
				const dx = e.clientX - (rect.left + rect.width / 2);
				const dy = e.clientY - (rect.top + rect.height / 2);
				const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
				onChange(Math.round(deg / DIRECTION_STEP) * DIRECTION_STEP);
			}}
			onPointerUp={() => setDragging(false)}
			onPointerCancel={() => setDragging(false)}
		>
			<svg className="mp-compass__svg" viewBox="0 0 100 100" aria-hidden="true">
				{COMPASS_TICKS.map((deg) => {
					const outer = compassPoint(48, deg);
					const inner = compassPoint(deg % 45 === 0 ? 42 : 45, deg);
					return (
						<line
							key={deg}
							x1={outer.x}
							y1={outer.y}
							x2={inner.x}
							y2={inner.y}
							className={deg % 45 === 0 ? "mp-compass__tick mp-compass__tick--main" : "mp-compass__tick"}
						/>
					);
				})}
				<circle cx={50} cy={50} r={radius} fill="none" stroke="rgba(74, 158, 255, 0.15)" strokeWidth={1} />
				{arc < 360 ? (
					<path
						d={`M 50 50 L ${wedgeStart.x} ${wedgeStart.y} A ${radius} ${radius} 0 ${largeArc} 1 ${wedgeEnd.x} ${wedgeEnd.y} Z`}
						fill={active ? "rgba(74, 158, 255, 0.22)" : "rgba(107, 138, 170, 0.14)"}
						stroke={stroke}
						strokeWidth={1}
						strokeDasharray={active ? undefined : "3 2"}
					/>
				) : (
					<circle cx={50} cy={50} r={radius} fill={active ? "rgba(74, 158, 255, 0.14)" : "rgba(107, 138, 170, 0.1)"} stroke={stroke} strokeWidth={1.5} />
				)}
				<path
					d={`M 50 50 L ${mid.x} ${mid.y}`}
					stroke={stroke}
					strokeWidth={2}
					strokeLinecap="round"
				/>
			</svg>
			{COMPASS_LABELS.map(({ deg, text }) => {
				const p = compassPoint(41, deg);
				return (
					<span
						key={deg}
						className="mp-compass__label"
						style={{ left: `${p.x}%`, top: `${p.y}%`, transform: "translate(-50%, -50%)" }}
					>
						{text}
					</span>
				);
			})}
			<span className="mp-center">{active ? "开启" : "关闭"}</span>
		</Box>
	);
};

export default ShieldPanel;
