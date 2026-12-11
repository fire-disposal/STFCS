import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	ArrowUp, ArrowDown, ArrowLeft, ArrowRight, RotateCcw, RotateCw,
	Check, ChevronRight, Lock, AlertTriangle, CheckCircle2, Info, MoveHorizontal,
} from "lucide-react";
import { Button, Box, Text, Badge, Flex } from "@radix-ui/themes";
import { useGameAction } from "@/hooks/useGameAction";
import { useUIStore } from "@/state/stores/uiStore";
import { useSelectedShip } from "@/hooks/useSelectedShip";
import { getShipGateReason, getShipControlReason } from "@/hooks/useShipControl";
import { useGamePlayerId } from "@/state/stores/gameStore";
import "./battle-panel-row.css";
import "./movement-panel.css";

type PhaseType = "A" | "B" | "C";
type TranslationLock = "FORWARD_BACKWARD" | "LEFT_RIGHT" | null;
type Direction = "forward" | "backward" | "left" | "right";

const PHASE_INFO: Record<PhaseType, { label: string; color: "green" | "amber" | "blue"; desc: string; axis: "平移" | "转向" }> = {
	A: { label: "阶段 A", color: "green", desc: "前后或左右平移", axis: "平移" },
	B: { label: "阶段 B", color: "amber", desc: "原地转向", axis: "转向" },
	C: { label: "阶段 C", color: "blue", desc: "前后或左右平移", axis: "平移" },
};

const DIRECTION_INFO: Record<Direction, { label: string; axis: "forward" | "strafe"; lock: Exclude<TranslationLock, null>; sign: number }> = {
	forward: { label: "前进", axis: "forward", lock: "FORWARD_BACKWARD", sign: 1 },
	backward: { label: "后退", axis: "forward", lock: "FORWARD_BACKWARD", sign: -1 },
	left: { label: "左移", axis: "strafe", lock: "LEFT_RIGHT", sign: -1 },
	right: { label: "右移", axis: "strafe", lock: "LEFT_RIGHT", sign: 1 },
};

const SLIDER_STEP = 5;

export interface MovementPanelProps {
	canControl?: boolean;
	shipId?: string;
}

type Feedback = { kind: "ok" | "error"; text: string } | null;

export const MovementPanel: React.FC<MovementPanelProps> = ({ canControl = true, shipId: shipIdOverride }) => {
	const { isAvailable, sendMove, sendRotate, sendAdvancePhase } = useGameAction();
	const { setMovementPreview } = useUIStore();
	const playerId = useGamePlayerId();

	const ship = useSelectedShip(shipIdOverride);
	const hasShip = Boolean(ship?.runtime);
	const movement = hasShip ? ship!.runtime.movement : null;
	const currentPhase = movement?.currentPhase ?? "DONE";
	const isTranslation = currentPhase === "A" || currentPhase === "C";

	const phaseAUsed = movement?.phaseAUsed ?? 0;
	const phaseCUsed = movement?.phaseCUsed ?? 0;
	const turnUsed = movement?.turnAngleUsed ?? 0;
	const phaseALock = (movement?.phaseALock ?? null) as TranslationLock;
	const phaseCLock = (movement?.phaseCLock ?? null) as TranslationLock;

	const maxSpeed = hasShip ? (ship!.spec.maxSpeed ?? 100) : 100;
	const maxTurnRate = hasShip ? (ship!.spec.maxTurnRate ?? 60) : 60;

	const phaseARemaining = Math.max(0, maxSpeed - phaseAUsed);
	const phaseCRemaining = Math.max(0, maxSpeed - phaseCUsed);
	const turnRemaining = Math.max(0, maxTurnRate - turnUsed);

	const phaseUsed = currentPhase === "A" ? phaseAUsed : currentPhase === "C" ? phaseCUsed : 0;
	const phaseRemaining = currentPhase === "A" ? phaseARemaining : currentPhase === "C" ? phaseCRemaining : 0;
	const currentPhaseLock = currentPhase === "A" ? phaseALock : currentPhase === "C" ? phaseCLock : null;
	const heading = hasShip ? ship!.runtime.heading ?? 0 : 0;
	const overloaded = hasShip ? ship!.runtime.overloaded : false;
	const hasMoved = movement?.hasMoved ?? false;
	const isDone = currentPhase === "DONE" || hasMoved;

	/* ---------- 门禁：一条原因，整面板共用 ---------- */
	const gateReason = useMemo(() => {
		if (!hasShip) return null;
		return getShipGateReason(ship, {
			panelCanControl: canControl,
			available: isAvailable(),
			extraChecks: [
				{ ok: !overloaded, reason: "过载中，无法移动或转向" },
				{ ok: !isDone, reason: "本回合移动已结束" },
			],
		});
	}, [hasShip, ship, playerId, canControl, isAvailable, overloaded, isDone]);
	const canAct = gateReason === null;

	/* ---------- 本地输入 ---------- */
	const [direction, setDirection] = useState<Direction | null>(null);
	const [translate, setTranslate] = useState(0);
	const [rotate, setRotate] = useState(0);
	const [translateDraft, setTranslateDraft] = useState("0");
	const [rotateDraft, setRotateDraft] = useState("0");
	const [feedback, setFeedback] = useState<Feedback>(null);
	const [busy, setBusy] = useState(false);
	const feedbackTimer = useRef<number | null>(null);

	useEffect(() => {
		setDirection(null);
		setTranslate(0);
		setRotate(0);
		setTranslateDraft("0");
		setRotateDraft("0");
	}, [currentPhase, ship?.$id]);

	useEffect(() => () => setMovementPreview(null), [setMovementPreview]);

	useEffect(() => () => {
		if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
	}, []);

	const flash = useCallback((kind: "ok" | "error", text: string) => {
		setFeedback({ kind, text });
		if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
		feedbackTimer.current = window.setTimeout(() => setFeedback(null), kind === "ok" ? 4000 : 6000);
	}, []);

	const clearPreview = useCallback(() => setMovementPreview(null), [setMovementPreview]);

	const remaining = { forward: phaseARemaining, strafe: phaseCRemaining, turn: turnRemaining };
	const shipId = ship?.$id;

	/* ---------- 预览 ---------- */
	const previewTranslation = useCallback((dir: Direction | null, value: number) => {
		if (!shipId) { clearPreview(); return; }
		if (dir === null) { clearPreview(); return; }
		const info = DIRECTION_INFO[dir];
		setMovementPreview({
			shipId,
			phase: currentPhase,
			mode: info.axis === "forward" ? "forward" : "strafe",
			value: info.sign * Math.abs(value),
			turn: 0,
			remaining,
			directionLocked: Boolean(currentPhaseLock),
		});
	}, [shipId, currentPhase, phaseARemaining, phaseCRemaining, turnRemaining, currentPhaseLock, setMovementPreview, clearPreview]);

	const previewRotation = useCallback((value: number) => {
		if (!shipId) return;
		setMovementPreview({
			shipId,
			phase: "B",
			mode: "forward",
			value: 0,
			turn: value,
			remaining,
			directionLocked: false,
		});
	}, [shipId, phaseARemaining, phaseCRemaining, turnRemaining, setMovementPreview]);

	/* ---------- 输入约束 ---------- */
	const applyTranslation = useCallback((raw: string) => {
		setTranslateDraft(raw);
		if (raw.trim() === "") { setTranslate(0); return; }
		const num = Number(raw);
		if (!Number.isFinite(num)) { setTranslate(0); return; }
		const rounded = Math.round(num);
		setTranslate(Math.max(0, Math.min(phaseRemaining, rounded)));
	}, [phaseRemaining]);

	const translateIssue = useMemo(() => {
		if (!isTranslation) return null;
		const raw = translateDraft.trim();
		if (raw === "") return "请输入整数";
		const num = Number(raw);
		if (!Number.isFinite(num) || !Number.isInteger(num)) return "只能输入整数米";
		if (num < 0) return "距离不能为负";
		if (num > phaseRemaining) return `本阶段最多 ${phaseRemaining}m，已按上限计`;
		return null;
	}, [isTranslation, translateDraft, phaseRemaining]);

	const isPhaseLockedDir = useCallback((dir: Direction) => {
		return currentPhaseLock !== null && currentPhaseLock !== DIRECTION_INFO[dir].lock;
	}, [currentPhaseLock]);

	const lockedAll = isTranslation && currentPhaseLock !== null && phaseRemaining > 0;

	const handleDirectionSelect = (dir: Direction) => {
		if (!canAct || isPhaseLockedDir(dir) || phaseRemaining <= 0) return;
		setDirection(dir);
		const next = Math.min(translate, phaseRemaining);
		setTranslate(next);
		setTranslateDraft(String(next));
		previewTranslation(dir, next);
	};

	const handleTranslateSlider = (value: number) => {
		const clamped = Math.max(0, Math.min(phaseRemaining, Math.round(value)));
		setTranslate(clamped);
		setTranslateDraft(String(clamped));
		previewTranslation(direction, clamped);
	};

	const handleRotateInput = (raw: string) => {
		setRotateDraft(raw);
		if (raw.trim() === "") { setRotate(0); return; }
		const num = Number(raw);
		if (!Number.isFinite(num)) { setRotate(0); return; }
		setRotate(Math.max(-turnRemaining, Math.min(turnRemaining, Math.round(num))));
	};

	const rotateIssue = useMemo(() => {
		if (currentPhase !== "B") return null;
		const raw = rotateDraft.trim();
		if (raw === "") return "请输入整数角度";
		const num = Number(raw);
		if (!Number.isFinite(num) || !Number.isInteger(num)) return "只能输入整数角度";
		if (Math.abs(num) > turnRemaining) return `剩余 ${turnRemaining}°，已按上限计`;
		return null;
	}, [currentPhase, rotateDraft, turnRemaining]);

	const stepRotate = (delta: number) => {
		const next = Math.max(-turnRemaining, Math.min(turnRemaining, rotate + delta));
		setRotate(next);
		setRotateDraft(String(next));
		previewRotation(next);
	};

	/* ---------- 提交 ---------- */
	const handleExecute = async () => {
		if (!canAct || busy || !shipId) return;
		if (isTranslation) {
			if (!direction || translate === 0) return;
			const info = DIRECTION_INFO[direction];
			const forward = info.axis === "forward" ? info.sign * translate : 0;
			const strafe = info.axis === "strafe" ? info.sign * translate : 0;
			clearPreview();
			setBusy(true);
			const ok = await sendMove(shipId, forward, strafe);
			setBusy(false);
			if (ok) {
				flash("ok", `已${info.label} ${translate}m`);
				setDirection(null);
				setTranslate(0);
				setTranslateDraft("0");
			} else {
				flash("error", "移动未生效，原因见提示");
			}
		} else if (currentPhase === "B") {
			if (rotate === 0) return;
			clearPreview();
			setBusy(true);
			const ok = await sendRotate(shipId, rotate);
			setBusy(false);
			if (ok) {
				flash("ok", `已${rotate > 0 ? "顺时针" : "逆时针"}转向 ${Math.abs(rotate)}°`);
				setRotate(0);
				setRotateDraft("0");
			} else {
				flash("error", "转向未生效，原因见提示");
			}
		}
	};

	const handleAdvancePhase = async () => {
		if (!canAct || busy || !shipId) return;
		clearPreview();
		setBusy(true);
		const ok = await sendAdvancePhase(shipId);
		setBusy(false);
		if (ok) {
			flash("ok", "已进入下一阶段");
		} else {
			flash("error", "阶段推进未生效，原因见提示");
		}
	};

	/* ---------- 空态 ---------- */
	if (!hasShip) {
		return (
			<Box className="battle-row battle-row--empty">
				<MoveHorizontal size={16} style={{ color: "#4a6a8a" }} />
				<Text size="2" color="gray">未选择舰船</Text>
				<Box className="mp-empty" style={{ height: "auto" }}>
					<Text size="1" color="gray">在地图或舰船列表中选中一艘舰船后可规划移动</Text>
				</Box>
			</Box>
		);
	}

	const phases: PhaseType[] = ["A", "B", "C"];
	const phaseIndex = phases.indexOf(currentPhase as PhaseType);
	const chosen = direction ? DIRECTION_INFO[direction] : null;
	const canExecute =
		canAct && !busy &&
		(isTranslation ? Boolean(direction) && translate > 0 : currentPhase === "B" && rotate !== 0);
	const executeHint = !canAct
		? null
		: currentPhase === "B"
			? rotate === 0 ? "先设定转向角度" : null
			: direction === null ? "先选择方向" : translate === 0 ? "距离需大于 0" : null;

	return (
		<Box className="battle-row mp-panel">
			{/* 列 1：阶段与预算 */}
			<Box className="battle-col mp-col mp-col--phases">
				<Box className="battle-col__header">
					<Text size="1" weight="bold">阶段</Text>
					<Text size="1" color="gray" style={{ marginLeft: "auto" }}>
						航速 {maxSpeed}m 转向 {maxTurnRate}°
					</Text>
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "stretch", padding: "6px 6px" }}>
					<Box className="mp-phases">
						{phases.map((p) => {
							const info = PHASE_INFO[p];
							const active = currentPhase === p;
							const passed = phaseIndex > -1 && phases.indexOf(p) < phaseIndex;
							const used = p === "A" ? phaseAUsed : p === "B" ? turnUsed : phaseCUsed;
							const max = p === "B" ? maxTurnRate : maxSpeed;
							const unit = p === "B" ? "°" : "m";
							const lock = p === "A" ? phaseALock : p === "C" ? phaseCLock : null;
							return (
								<Box
									key={p}
									className={`mp-phase ${active ? "mp-phase--active" : ""} ${passed || isDone ? "mp-phase--done" : ""}`}
								>
									<Box className="mp-phase__step">{p}</Box>
									<Box className="mp-phase__body">
										<Box className="mp-phase__line">
											<Text className="mp-phase__label">{info.desc}</Text>
											<Text className="mp-phase__value">
												{used}/{max}{unit}
											</Text>
										</Box>
										<Box className="mp-budget__track" style={{ height: 4 }}>
											<Box
												className="mp-budget__used"
												style={{
													width: `${max > 0 ? Math.min(100, (used / max) * 100) : 0}%`,
													background: passed || isDone ? "#3a5a7a" : undefined,
												}}
											/>
										</Box>
									</Box>
									{lock && (
										<Text className="mp-phase__lock" title="本阶段方向已锁定" aria-label={`已锁定${lock === "FORWARD_BACKWARD" ? "前后" : "左右"}`}>
											<Lock size={11} />
										</Text>
									)}
								</Box>
							);
						})}
					</Box>

					{!isDone && !isTranslation && currentPhase === "B" && (
						<Box className="mp-budget">
							<Box className="mp-budget__head">
								<Text size="1" color="gray">剩余转向</Text>
								<strong style={{ color: turnRemaining === 0 ? "#ff6b6b" : undefined }}>{turnRemaining}°</strong>
							</Box>
							<Box className="mp-budget__track">
								<Box className="mp-budget__used" style={{ width: `${maxTurnRate > 0 ? (turnUsed / maxTurnRate) * 100 : 0}%`, background: "#f1c40f" }} />
								<Box
									className="mp-budget__pending"
									style={{
										left: `${maxTurnRate > 0 ? (turnUsed / maxTurnRate) * 100 : 0}%`,
										width: `${maxTurnRate > 0 ? (Math.abs(rotate) / maxTurnRate) * 100 : 0}%`,
									}}
								/>
							</Box>
						</Box>
					)}

					{isDone && (
						<Flex align="center" gap="1" className="mp-hint">
							<CheckCircle2 size={12} style={{ color: "#2ecc71" }} />
							<Text size="1" color="gray">本回合移动已结束，等待结束回合</Text>
						</Flex>
					)}
				</Box>
			</Box>

			<Box className="battle-divider" />

			{/* 列 2：方向与数值 */}
			<Box className="battle-col mp-col mp-col--input">
				<Box className="battle-col__header">
					<Text size="1" weight="bold">{isDone ? "本回合完成" : PHASE_INFO[currentPhase as PhaseType].label}</Text>
					{currentPhaseLock && (
						<Badge size="1" color="amber" variant="soft">
							<Lock size={9} /> 仅{currentPhaseLock === "FORWARD_BACKWARD" ? "前后" : "左右"}
						</Badge>
					)}
					{isTranslation && phaseRemaining > 0 && !currentPhaseLock && (
						<Text size="1" color="gray" style={{ marginLeft: "auto" }}>首选方向决定锁定</Text>
					)}
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "stretch", padding: "6px 6px" }}>
					{isDone ? (
						<Flex direction="column" gap="2" justify="center" style={{ flex: 1 }}>
							<Box className="mp-done">
								<Text size="1">平移 {phaseAUsed + phaseCUsed}m，上限 {maxSpeed * 2}m</Text>
								<Text size="1">转向 {turnUsed}°，上限 {maxTurnRate}°</Text>
							</Box>
							<Text size="1" color="gray">换回合后阶段与预算重置</Text>
						</Flex>
					) : isTranslation ? (
						<Flex direction="column" gap="6px" style={{ flex: 1, minHeight: 0 }}>
							<Flex className="mp-dial-row" align="center">
								<Box className="mp-dial" role="group" aria-label="平移方向">
									<Box gridColumn="2" gridRow="1">
										<DialButton dir="forward" selected={direction === "forward"} disabled={!canAct || isPhaseLockedDir("forward") || phaseRemaining <= 0} locked={isPhaseLockedDir("forward")} onClick={handleDirectionSelect} />
									</Box>
									<Box gridColumn="1" gridRow="2">
										<DialButton dir="left" selected={direction === "left"} disabled={!canAct || isPhaseLockedDir("left") || phaseRemaining <= 0} locked={isPhaseLockedDir("left")} onClick={handleDirectionSelect} />
									</Box>
									<Box className="mp-dial__center">
										<span
											className="mp-heading__arrow"
											style={{ transform: `rotate(${heading}deg)`, borderBottomColor: direction ? "#f1c40f" : "#4a9eff" }}
											title={`船体朝向 ${Math.round(heading)}°`}
											aria-label={`船体朝向 ${Math.round(heading)} 度`}
										/>
									</Box>
									{/* 窄容器：方向盘缩成一行四键，朝向由中央箭头姿态标注 */}
									{(["forward", "backward", "left", "right"] as const).map((dir, index) => (
										<Box key={`compact-${dir}`} gridColumn={String(index + 1)} gridRow="4" className="mp-dial__compact">
											<DialButton dir={dir} selected={direction === dir} disabled={!canAct || isPhaseLockedDir(dir) || phaseRemaining <= 0} locked={isPhaseLockedDir(dir)} onClick={handleDirectionSelect} />
										</Box>
									))}
									<Box gridColumn="3" gridRow="2">
										<DialButton dir="right" selected={direction === "right"} disabled={!canAct || isPhaseLockedDir("right") || phaseRemaining <= 0} locked={isPhaseLockedDir("right")} onClick={handleDirectionSelect} />
									</Box>
									<Box gridColumn="2" gridRow="3">
										<DialButton dir="backward" selected={direction === "backward"} disabled={!canAct || isPhaseLockedDir("backward") || phaseRemaining <= 0} locked={isPhaseLockedDir("backward")} onClick={handleDirectionSelect} />
									</Box>
								</Box>

								<Flex direction="column" className="mp-input-col" gap="4px">
									{chosen ? (
										<>
											<Box className="mp-input-row">
												<input
													className={`mp-input ${translateIssue ? "mp-input--invalid" : ""}`}
													type="text"
													inputMode="numeric"
													pattern="-?[0-9]*"
													value={translateDraft}
													aria-label="平移距离（米）"
													aria-invalid={Boolean(translateIssue)}
													onChange={(e) => applyTranslation(e.target.value)}
													disabled={!canAct}
													onKeyDown={(e) => { if (e.key === "Enter" && canExecute) void handleExecute(); }}
												/>
												<Text size="1" color="gray">m</Text>
												<Text size="1" className="mp-source__arrow"> | </Text>
												<Text size="1" style={{ color: "#cfe8ff" }}>{chosen.label}</Text>
											</Box>
											<input
												className="mp-slider"
												type="range"
												min={0}
												max={phaseRemaining}
												step={SLIDER_STEP}
												value={translate}
												onChange={(e) => handleTranslateSlider(Number(e.target.value))}
												disabled={!canAct || phaseRemaining === 0}
												aria-label="平移距离滑块"
											/>
										</>
									) : (
										<Flex align="center" gap="1">
											<Info size={12} style={{ color: "#4a6a8a", flexShrink: 0 }} />
											<Text size="1" color="gray">选择箭头设定方向，再输入距离</Text>
										</Flex>
									)}
									<Box className="mp-hint-slot">
										{translateIssue ? (
											<Text className="mp-hint mp-hint--warn">{translateIssue}</Text>
										) : (
											<Text className="mp-hint">
												{phaseRemaining === 0 ? `阶段 ${currentPhase} 预算已用完，可跳过` : `本阶段剩余 ${phaseRemaining}m，整数，步进 ${SLIDER_STEP}m`}
											</Text>
										)}
									</Box>
								</Flex>
							</Flex>

							<Box className="mp-budget">
								<Box className="mp-budget__head">
									<Text size="1" color="gray"><span className="mp-long">阶段 </span>{currentPhase} 已用 {phaseUsed}m</Text>
									<strong>{phaseRemaining - translate}m</strong>
								</Box>
								<Box className="mp-budget__track">
									<Box className="mp-budget__used" style={{ width: `${maxSpeed > 0 ? (phaseUsed / maxSpeed) * 100 : 0}%` }} />
									<Box
										className="mp-budget__pending"
										style={{
											left: `${maxSpeed > 0 ? (phaseUsed / maxSpeed) * 100 : 0}%`,
											width: `${maxSpeed > 0 ? (translate / maxSpeed) * 100 : 0}%`,
										}}
									/>
								</Box>
							</Box>
						</Flex>
					) : (
						<Flex direction="column" gap="6px" style={{ flex: 1, minHeight: 0 }}>
							<Flex align="center" gap="4px">
								<Button size="1" variant="soft" color="gray" onClick={() => stepRotate(-15)} disabled={!canAct} title="逆时针 15°" aria-label="逆时针 15 度">
									<RotateCcw size={13} />
								</Button>
								<Flex direction="column" className="mp-input-col" gap="4px">
									<Box className="mp-input-row">
										<input
											className={`mp-input ${rotateIssue ? "mp-input--invalid" : ""}`}
											type="text"
											inputMode="numeric"
											pattern="-?[0-9]*"
											value={rotateDraft}
											aria-label="转向角度（度，正为顺时针）"
											aria-invalid={Boolean(rotateIssue)}
											onChange={(e) => handleRotateInput(e.target.value)}
											disabled={!canAct}
											onKeyDown={(e) => { if (e.key === "Enter" && canExecute) void handleExecute(); }}
										/>
										<Text size="1" style={{ color: rotate > 0 ? "#4a9eff" : rotate < 0 ? "#ff6f8f" : "#6b8aaa" }}>°</Text>
										<Text size="1" color="gray">
											{rotate > 0 ? "顺时针" : rotate < 0 ? "逆时针" : "未设定"}
										</Text>
									</Box>
									<input
										className="mp-slider"
										type="range"
										min={-turnRemaining}
										max={turnRemaining}
										step={SLIDER_STEP}
										value={rotate}
										onChange={(e) => stepRotate(Number(e.target.value) - rotate)}
										disabled={!canAct || turnRemaining === 0}
										aria-label="转向角度滑块"
									/>
								</Flex>
								<Button size="1" variant="soft" color="gray" onClick={() => stepRotate(15)} disabled={!canAct} title="顺时针 15°" aria-label="顺时针 15 度">
									<RotateCw size={13} />
								</Button>
							</Flex>
							<Box className="mp-budget">
								<Box className="mp-budget__head">
									<Text size="1" color="gray"><span className="mp-long">阶段 </span>B 已用 {turnUsed}°</Text>
									<strong>{turnRemaining - Math.abs(rotate)}°</strong>
								</Box>
								<Box className="mp-budget__track">
									<Box className="mp-budget__used" style={{ width: `${maxTurnRate > 0 ? (turnUsed / maxTurnRate) * 100 : 0}%`, background: "#f1c40f" }} />
									<Box
										className="mp-budget__pending"
										style={{
											left: `${maxTurnRate > 0 ? (turnUsed / maxTurnRate) * 100 : 0}%`,
											width: `${maxTurnRate > 0 ? (Math.abs(rotate) / maxTurnRate) * 100 : 0}%`,
										}}
									/>
								</Box>
							</Box>
							<Box className="mp-hint-slot">
								<Text className={rotateIssue ? "mp-hint mp-hint--warn" : "mp-hint"}>
									{rotateIssue ?? `剩余 ${turnRemaining}°，整数，步进 ${SLIDER_STEP}°`}
								</Text>
							</Box>
						</Flex>
					)}
				</Box>
			</Box>

			<Box className="battle-divider" />

			{/* 列 3：指令 */}
			<Box className="battle-col mp-col mp-col--actions">
				<Box className="battle-col__header">
					<Text size="1" weight="bold">指令</Text>
				</Box>
				<Box className="battle-col__content" style={{ alignItems: "stretch", padding: "6px 6px" }}>
					<Box className="mp-actions">
					<Box className="mp-actions__main">
						{gateReason && (
							<Box
								className={`mp-gate ${["舰船已摧毁", "未连接房间", "舰船数据缺失", "过载中，无法移动或转向"].some((r) => gateReason.startsWith(r)) ? "mp-gate--hard" : ""}`}
								role="status"
							>
								<AlertTriangle size={11} style={{ flexShrink: 0, marginTop: 1 }} />
								<Text size="1" style={{ color: "inherit" }}>{gateReason}</Text>
							</Box>
						)}
						<Button
							size="2"
							variant="solid"
							color={currentPhase === "B" ? "amber" : currentPhase === "C" ? "blue" : "green"}
							onClick={handleExecute}
							disabled={!canExecute}
							style={{ minHeight: 32 }}
						>
							<Check size={14} /> {busy ? "提交中" : "执行"}
						</Button>
						{!gateReason && executeHint && (
							<Text className="mp-hint">{executeHint}</Text>
						)}
						<Button size="1" variant="soft" color="gray" onClick={handleAdvancePhase} disabled={!canAct || busy} title="不移动，直接进入下一阶段">
							<ChevronRight size={12} /> 跳过阶段
						</Button>
					</Box>
					<Box className="mp-actions__status">
						{feedback ? (
							<Box className={`mp-flash ${feedback.kind === "error" ? "mp-flash--error" : ""}`} role="status" aria-live="polite">
								{feedback.kind === "ok" ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
								<Text size="1" style={{ color: "inherit" }}>{feedback.text}</Text>
							</Box>
						) : (
							<Text className="mp-hint">
								{lockedAll ? "另一组方向已锁定" : "执行后可继续移动，预算用完需跳过"}
							</Text>
						)}
					</Box>
					</Box>
				</Box>
			</Box>
		</Box>
	);
};

function DialButton(props: {
	dir: Direction;
	selected: boolean;
	disabled: boolean;
	locked: boolean;
	onClick: (dir: Direction) => void;
}) {
	const { dir, selected, disabled, locked, onClick } = props;
	const info = DIRECTION_INFO[dir];
	const Icon = dir === "forward" ? ArrowUp : dir === "backward" ? ArrowDown : dir === "left" ? ArrowLeft : ArrowRight;
	return (
		<button
			type="button"
			className={`mp-dial__btn ${selected ? "mp-dial__btn--selected" : ""}`}
			data-axis={info.axis}
			disabled={disabled}
			onClick={() => onClick(dir)}
			aria-pressed={selected}
			title={locked ? `${info.label}：方向已锁定` : info.label}
			aria-label={info.label}
		>
			{locked ? <Lock size={11} /> : <Icon size={13} />}
		</button>
	);
}

export default MovementPanel;
