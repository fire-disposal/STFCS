/**
 * WeaponPanel - 武器火控面板
 *
 * 左列：按挂载点分组的武器，含状态徽标与不可用原因
 * 中列：选中武器的参数与射界
 * 右列：射程射界内的可选目标，按目标分配发数
 * 底栏：合计发数、开火与偏差
 *
 * 分配约束与服务端 validateAttackAllocations 一致：
 * 单武器总发数 ≤ 连射数；不允许多目标的武器只能选一个目标。
 */

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { ShipTargetingResultSchema } from "@vt/data";
import { Crosshair, Swords, Loader2, Minus, Plus, ChevronsUp, AlertTriangle, LocateFixed, Eye, Zap } from "lucide-react";
import { Button, Flex, Box, Text, Badge, IconButton, Tooltip } from "@radix-ui/themes";
import { useGameAction } from "@/hooks/useGameAction";
import { useSelectedShip } from "@/hooks/useSelectedShip";
import { useShipControl } from "@/hooks/useShipControl";
import { useUIStore } from "@/state/stores/uiStore";
import { UI_CONFIG } from "@/config/constants";
import { notify } from "@/ui/shared/Notification";
import "./weapon-panel.css";

const DAMAGE_TYPE_COLORS = UI_CONFIG.COLORS.DAMAGE_TYPE;

type WeaponState = "READY" | "COOLDOWN" | "FIRED" | "DISABLED";

const STATE_META: Record<string, { label: string; tone: string }> = {
	READY: { label: "待命", tone: "ready" },
	COOLDOWN: { label: "冷却", tone: "cooldown" },
	FIRED: { label: "已开火", tone: "fired" },
	DISABLED: { label: "不可用", tone: "unavailable" },
};

/** 护甲象限（船头起顺时针） */
const QUADRANT_LABELS = ["船首", "右前", "右后", "船尾", "左后", "左前"];
const QUADRANT_ORDER = [0, 1, 2, 3, 4, 5];

type FilterMode = "valid" | "all";

interface WeaponStatus {
	mountId: string;
	name: string;
	damageType: string;
	damage: number;
	state: string;
	statusKey: string;
	stateLabel: string;
	reason?: string;
	blocked: boolean;
	cooldown: number;
	fluxCost: number;
	specCooldown: number;
	range: number;
	minRange: number;
	arc: number;
	facing: number;
	burstCount: number;
	multiTarget: boolean;
	tags: string[];
	mountDisplayName?: string;
	mountSize?: string;
	group: string;
}

interface TargetInfo {
	id: string;
	name: string;
	distance: number;
	inRange: boolean;
	inArc: boolean;
	quadrant?: number;
}

interface WeaponTargetingData {
	mountId: string;
	validTargets: TargetInfo[];
	uiStatus: "FIRED" | "UNAVAILABLE" | "READY" | "READY_WITH_TARGETS";
	unavailableReason?: string;
	allowsMultipleTargets?: boolean;
}

export interface WeaponPanelProps {
	canControl?: boolean;
	shipId?: string;
}

function formatMountLabel(weapon: { mountId: string; mountDisplayName?: string; mountSize?: string }): string {
	if (weapon.mountDisplayName) return weapon.mountDisplayName;
	const match = weapon.mountId.match(/(\d+)\s*$/);
	return match ? `挂点 ${Number(match[1]) + 1}` : weapon.mountId;
}

function formatRange(min: number, max: number): string {
	return min > 0 ? `${min}–${max}` : `${max}`;
}

/** 有效目标：在射程且射界内 */
function isValidTarget(t: TargetInfo): boolean {
	return t.inRange && t.inArc;
}

/** 目标不可选的说明 */
function targetBlockReason(t: TargetInfo): string | null {
	if (isValidTarget(t)) return null;
	if (!t.inRange && !t.inArc) return "超出射程与射界";
	if (!t.inRange) return t.distance > 0 ? "超出射程" : "低于最小射程";
	return "不在射界内";
}

type DisabledReason = { text: string; severity: "block" | "hint" } | null;

export const WeaponPanel: React.FC<WeaponPanelProps> = ({ canControl = true, shipId: shipIdOverride }) => {
	const [selectedMountId, setSelectedMountId] = useState<string | null>(null);
	const setGlobalSelectedWeaponMountId = useUIStore((state) => state.setSelectedWeaponMountId);
	const [allocations, setAllocations] = useState<Record<string, number>>({});
	const [filter, setFilter] = useState<FilterMode>("valid");
	const [controlMode, setControlMode] = useState<"command" | "view">("command");
	const [isLoading, setIsLoading] = useState(false);
	const [showStats, setShowStats] = useState(true);
	const [showArc, setShowArc] = useState(false);
	const [allWeaponsTargeting, setAllWeaponsTargeting] = useState<Map<string, WeaponTargetingData>>(new Map());

	const { isAvailable, sendAttack, sendDeviation, sendQuery } = useGameAction();

	const ship = useSelectedShip(shipIdOverride);
	const control = useShipControl(ship);
	const hasShip = !!(ship && ship.runtime);
	const canAct = canControl && control.canControl && hasShip && isAvailable();

	// 按挂载点整理武器（保持 spec 顺序）
	const weapons = useMemo<WeaponStatus[]>(() => {
		if (!ship?.runtime) return [];
		const runtime = ship.runtime;

		return (ship.spec.mounts ?? [])
			.filter((m) => m.weapon)
			.map((m) => {
				const weaponSpec = m.weapon!.spec;
				const weaponRuntime = runtime.weapons?.find((w) => w.mountId === m.id);
				const state = (weaponRuntime?.state ?? "READY") as WeaponState;
				const cooldown = weaponRuntime?.cooldownRemaining ?? 0;

				let statusKey: string = state;
				let reason: string | undefined;
				if (runtime.overloaded && state !== "FIRED") {
					statusKey = "UNAVAILABLE";
					reason = "舰船过载";
				} else if (state === "COOLDOWN") {
					reason = cooldown > 0 ? `冷却 ${cooldown} 回合` : "冷却中";
				} else if (state === "DISABLED") {
					reason = runtime.overloaded ? "舰船过载" : "武器禁用";
				}

				return {
					mountId: m.id,
					name: m.weapon!.metadata?.name ?? m.displayName ?? m.id,
					damageType: weaponSpec.damageType,
					damage: weaponSpec.damage ?? 0,
					state,
					statusKey,
					stateLabel: (STATE_META[statusKey] ?? STATE_META.READY).label,
					reason,
					blocked: state !== "READY" || !!runtime.overloaded,
					cooldown,
					fluxCost: weaponSpec.fluxCostPerShot ?? 0,
					specCooldown: weaponSpec.cooldown ?? 0,
					range: weaponSpec.range ?? 1000,
					minRange: weaponSpec.minRange ?? 0,
					arc: m.arc,
					facing: m.facing ?? 0,
					burstCount: weaponSpec.burstCount ?? 1,
					multiTarget: !!weaponSpec.allowsMultipleTargets,
					tags: weaponSpec.tags ?? [],
					mountDisplayName: m.displayName,
					mountSize: m.size,
					group: m.group ?? "",
				};
			});
	}, [ship]);

	// 查询火控数据（按舰船 id 触发，避免每次 state:patch 都打一次 RPC）
	const shipId = ship?.$id ?? null;
	const fetchTargeting = useCallback(async () => {
		if (!canAct || !shipId) {
			setAllWeaponsTargeting(new Map());
			return;
		}

		setIsLoading(true);
		try {
			const result = await sendQuery("targets", shipId);
			const parsed = ShipTargetingResultSchema.safeParse(result);
			if (!parsed.success) {
				console.warn("Unexpected targeting payload:", parsed.error.message);
				return;
			}
			const map = new Map<string, WeaponTargetingData>();
			for (const weaponData of parsed.data.weapons) {
				const validTargets: TargetInfo[] = weaponData.validTargets.map((t) => ({
					id: t.targetId,
					name: t.targetName || t.targetId.slice(-6),
					distance: t.distance,
					inRange: t.inRange,
					inArc: t.inArc,
					quadrant: t.targetQuadrant,
				}));
				map.set(weaponData.mountId, {
					mountId: weaponData.mountId,
					validTargets,
					uiStatus: weaponData.uiStatus ?? "READY",
					unavailableReason: weaponData.unavailableReason,
					allowsMultipleTargets: weaponData.allowsMultipleTargets,
				});
			}
			setAllWeaponsTargeting(map);
		} catch (error) {
			console.warn("Failed to query targeting data:", error);
		} finally {
			setIsLoading(false);
		}
	}, [canAct, shipId, sendQuery]);

	useEffect(() => {
		void fetchTargeting();
	}, [fetchTargeting]);

	// 切换舰船或武器状态变化时重新取火控数据
	useEffect(() => {
		if (!shipId || !canAct) return;
		return useUIStore.subscribe((state, prev) => {
			if (state.selectedShipId !== prev.selectedShipId) void fetchTargeting();
		});
	}, [shipId, canAct, fetchTargeting]);

	const weaponRuntimeSignature = useMemo(() => {
		const list = ship?.runtime?.weapons ?? [];
		return `${ship?.runtime?.hasFired ?? false}|${ship?.runtime?.overloaded ?? false}|${list.map((w) => `${w.mountId}:${w.state}:${w.cooldownRemaining ?? 0}`).join(",")}`;
	}, [ship]);

	const lastSignatureRef = useRef<string | null>(null);
	useEffect(() => {
		if (lastSignatureRef.current === null) {
			lastSignatureRef.current = weaponRuntimeSignature;
			return;
		}
		if (lastSignatureRef.current === weaponRuntimeSignature) return;
		lastSignatureRef.current = weaponRuntimeSignature;
		void fetchTargeting();
	}, [weaponRuntimeSignature, fetchTargeting]);

	// 默认选中第一个可开火的武器
	useEffect(() => {
		if (weapons.length === 0) {
			if (selectedMountId) setSelectedMountId(null);
			return;
		}
		if (!selectedMountId || !weapons.some((w) => w.mountId === selectedMountId)) {
			const first = weapons.find((w) => !w.blocked) ?? weapons[0];
			setSelectedMountId(first.mountId);
		}
	}, [weapons, selectedMountId]);

	// 同步本地选中到全局 store（渲染器据此高亮射界）；卸载时只清理仍属于自己的值
	useEffect(() => {
		setGlobalSelectedWeaponMountId(selectedMountId);
	}, [selectedMountId, setGlobalSelectedWeaponMountId]);

	useEffect(() => () => {
		if (useUIStore.getState().selectedWeaponMountId === selectedMountId) {
			setGlobalSelectedWeaponMountId(null);
		}
	}, [selectedMountId, setGlobalSelectedWeaponMountId]);

	const currentWeapon = useMemo(
		() => weapons.find((w) => w.mountId === selectedMountId) ?? null,
		[weapons, selectedMountId],
	);

	const currentTargeting = selectedMountId ? allWeaponsTargeting.get(selectedMountId) : undefined;

	const targetRows = useMemo<TargetInfo[]>(() => {
		const list = currentTargeting?.validTargets ?? [];
		return filter === "valid" ? list.filter(isValidTarget) : list;
	}, [currentTargeting, filter]);

	// 清理已不在列表中的分配
	useEffect(() => {
		const ids = new Set(targetRows.map((t) => t.id));
		setAllocations((prev) => {
			const next: Record<string, number> = {};
			let changed = false;
			for (const [id, shots] of Object.entries(prev)) {
				if (ids.has(id)) next[id] = shots;
				else changed = true;
			}
			return changed ? next : prev;
		});
	}, [targetRows]);

	const maxTargets = currentWeapon ? (currentWeapon.multiTarget ? Infinity : 1) : Infinity;
	const usedShots = useMemo(() => Object.values(allocations).reduce((sum, n) => sum + n, 0), [allocations]);
	const selectedTargetCount = useMemo(() => Object.keys(allocations).length, [allocations]);
	const burst = currentWeapon?.burstCount ?? 1;
	const remainingShots = Math.max(0, burst - usedShots);
	const burstFull = remainingShots === 0;
	const canAddTarget = selectedTargetCount < maxTargets;

	const handleSelectWeapon = useCallback((weapon: WeaponStatus) => {
		setSelectedMountId(weapon.mountId);
		setAllocations({});
	}, []);

	const adjustShots = useCallback((targetId: string, delta: number) => {
		setAllocations((prev) => {
			const next = { ...prev };
			const current = next[targetId] ?? 0;
			if (delta > 0) {
				if (current === 0 && Object.keys(prev).length >= maxTargets) return prev;
				if (usedShots >= burst) return prev;
				next[targetId] = current + 1;
			} else {
				const value = current + delta;
				if (value <= 0) delete next[targetId];
				else next[targetId] = value;
			}
			return next;
		});
	}, [burst, usedShots, maxTargets]);

	const setShotsTo = useCallback((targetId: string, shots: number) => {
		setAllocations((prev) => {
			if (shots <= 0) {
				const next = { ...prev };
				delete next[targetId];
				return next;
			}
			const others = Object.entries(prev).reduce((sum, [id, n]) => (id === targetId ? sum : sum + n), 0);
			if (!(targetId in prev) && Object.keys(prev).length >= maxTargets) return prev;
			const value = Math.max(1, Math.min(shots, burst - others));
			if (value <= 0) return prev;
			return { ...prev, [targetId]: value };
		});
	}, [burst, maxTargets]);

	// 单目标武器换目标时直接替换
	const handleToggleTarget = useCallback((target: TargetInfo) => {
		if (!isValidTarget(target)) return;
		if (target.id in allocations) {
			adjustShots(target.id, -1);
			return;
		}
		if (!canAddTarget) {
			if (!currentWeapon?.multiTarget) {
				setAllocations({ [target.id]: Math.min(1, burst) });
			}
			return;
		}
		adjustShots(target.id, 1);
	}, [allocations, canAddTarget, currentWeapon?.multiTarget, burst, adjustShots]);

	const clearAllocations = useCallback(() => setAllocations({}), []);

	// 开火
	const firePendingRef = useRef(false);
	const handleFire = useCallback(async () => {
		if (!canAct || !selectedMountId || usedShots === 0 || firePendingRef.current) return;

		firePendingRef.current = true;
		const targets = Object.entries(allocations).map(([targetId, shots]) => ({ targetId, shots }));
		try {
			const ok = await sendAttack(ship!.$id, [{ mountId: selectedMountId, targets }]);
			if (ok) {
				notify.success("开火指令已发送");
				setAllocations({});
				void fetchTargeting();
			}
		} finally {
			firePendingRef.current = false;
		}
	}, [canAct, selectedMountId, usedShots, allocations, ship, sendAttack, fetchTargeting]);

	// 偏差（模拟未命中）
	const handleDeviation = useCallback(async () => {
		if (!canAct || !selectedMountId || usedShots === 0) return;
		const targets = Object.entries(allocations).map(([targetId, shots]) => ({ targetId, shots }));
		const ok = await sendDeviation(ship!.$id, [{ mountId: selectedMountId, targets }]);
		if (ok) setAllocations({});
	}, [canAct, selectedMountId, usedShots, allocations, ship, sendDeviation]);

	// ---- 禁用说明 ----
	const validTargetCount = useMemo(
		() => (currentTargeting?.validTargets ?? []).filter(isValidTarget).length,
		[currentTargeting],
	);
	const isLoadingTargets = isLoading && !currentTargeting;

	const fireReason = useMemo<DisabledReason>(() => {
		if (!canControl) return { text: "无权操作此舰船", severity: "block" };
		if (control.reason) return { text: control.reason, severity: "block" };
		if (!isAvailable()) return { text: "连接中断", severity: "block" };
		if (!currentWeapon) return { text: "未选择武器", severity: "block" };
		if (currentWeapon.blocked) return { text: currentWeapon.reason ?? "武器不可用", severity: "block" };
		if (isLoadingTargets) return { text: "正在获取目标", severity: "hint" };
		if (validTargetCount === 0) {
			return { text: currentTargeting?.unavailableReason ? "射界内无目标" : "无有效目标", severity: "block" };
		}
		if (selectedTargetCount === 0) return { text: "选择目标并分配发数", severity: "hint" };
		if (usedShots === 0) return { text: "分配至少 1 发", severity: "hint" };
		return null;
	}, [
		canControl,
		control.reason,
		isAvailable,
		currentWeapon,
		isLoadingTargets,
		validTargetCount,
		currentTargeting,
		selectedTargetCount,
		usedShots,
	]);

	const fireDisabled = fireReason !== null;

	// ---- 空态 ----
	if (!hasShip) {
		return (
			<Flex className="weapon-panel weapon-panel--empty" gap="2" align="center">
				<Crosshair size={14} />
				<Text size="1" color="gray">点击选择舰船</Text>
			</Flex>
		);
	}

	if (weapons.length === 0) {
		return (
			<Flex className="weapon-panel weapon-panel--empty" gap="2" align="center">
				<Crosshair size={14} />
				<Text size="1" color="gray">该舰船无武器挂载</Text>
			</Flex>
		);
	}

	const infoWeapon = currentWeapon ?? weapons[0];
	const groupEntries: Array<{ key: string; items: WeaponStatus[] }> = [];
	for (const weapon of weapons) {
		const key = weapon.group || "";
		const last = groupEntries[groupEntries.length - 1];
		if (last && last.key === key) last.items.push(weapon);
		else groupEntries.push({ key, items: [weapon] });
	}

	const infoTargeting = currentWeapon ? currentTargeting : undefined;
	const statRows = [
		{ label: "射程", value: formatRange(infoWeapon.minRange, infoWeapon.range) },
		{ label: "射界", value: `${infoWeapon.arc}°` },
		{ label: "转向", value: `${infoWeapon.facing}°` },
		{ label: "连射", value: String(infoWeapon.burstCount) },
		{ label: "伤害", value: String(infoWeapon.damage), key: true },
		{ label: "每发辐能", value: String(infoWeapon.fluxCost), key: true },
		{ label: "冷却", value: infoWeapon.cooldown > 0 ? `${infoWeapon.cooldown} 回合` : infoWeapon.specCooldown > 0 ? `装填 ${infoWeapon.specCooldown} 回合` : "无" },
		{ label: "多目标", value: infoWeapon.multiTarget ? "允许" : "单目标" },
	].map((row) => (
		<Box key={row.label} className={`weapon-stat-row${row.key ? " weapon-stat-row--key" : ""}`}>
			<Text size="1" color="gray">{row.label}</Text>
			<Text size="1">{row.value}</Text>
		</Box>
	));

	return (
		<Flex className={`weapon-panel weapon-panel--${controlMode}${showStats ? " show-stats" : ""}${showArc ? " show-arc" : ""}`}>
			{/* 列1：按挂载点分组的武器 */}
			<Box className="weapon-col weapon-col--list">
				<Flex className="weapon-col__header" align="center" gap="1">
					<Crosshair size={12} />
					<Text size="1" weight="bold">武器</Text>
					<Text size="1" color="gray" className="weapon-col__count">
						{weapons.filter((w) => !w.blocked).length}/{weapons.length}
					</Text>
					<Box className="weapon-col__spacer" />
					<Box className="weapon-col__toolbar">
						<button
							type="button"
							className={`weapon-chip ${controlMode === "view" ? "weapon-chip--active" : ""}`}
							onClick={() => setControlMode((mode) => (mode === "command" ? "view" : "command"))}
							aria-pressed={controlMode === "view"}
							title={controlMode === "command" ? "隐藏指令栏，只查看状态" : "显示开火指令栏"}
						>
							{controlMode === "command" ? <Eye size={10} /> : <Zap size={10} />}
							{controlMode === "command" ? "查看" : "指令"}
						</button>
					</Box>
				</Flex>
				<Box className="weapon-col__content weapon-list">
					{groupEntries.map((group) => (
						<Box key={group.key || "__ungrouped__"} className="weapon-group">
							<Box className="weapon-group__label">{group.key || "挂载"}</Box>
							{group.items.map((w) => {
								const active = w.mountId === selectedMountId;
								const targetData = allWeaponsTargeting.get(w.mountId);
								const validCount = targetData ? targetData.validTargets.filter(isValidTarget).length : 0;
								return (
									<button
										key={w.mountId}
										type="button"
										className={`weapon-item weapon-item--${w.statusKey.toLowerCase()} ${active ? "weapon-item--selected" : ""}`}
										onClick={() => handleSelectWeapon(w)}
										title={w.reason ?? (validCount > 0 ? `${w.name}，有效目标 ${validCount}` : w.name)}
									>
										<Box className="weapon-item__line">
											<Text size="1" className="weapon-item__name">{w.name}</Text>
											<Badge size="1" className={`weapon-status weapon-status--${(STATE_META[w.statusKey] ?? STATE_META.READY).tone}`}>
												{w.stateLabel}
											</Badge>
										</Box>
										<Box className="weapon-item__meta">
											<Text size="1" color="gray">{formatMountLabel(w)}</Text>
											<Text size="1" className="weapon-item__targets">
												{!w.blocked && validCount > 0 ? `目标 ${validCount}` : ""}
											</Text>
										</Box>
										{w.reason ? (
											<Text size="1" className="weapon-item__reason">{w.reason}</Text>
										) : validCount === 0 && targetData && !isLoading ? (
											<Text size="1" className="weapon-item__reason">射界内无目标</Text>
										) : null}
									</button>
								);
							})}
						</Box>
					))}
				</Box>
			</Box>

			{/* 列2：武器参数与射界 */}
			<Box className="weapon-col weapon-col--info">
				<Flex className="weapon-col__header" align="center" gap="2">
					<Text size="1" weight="bold" className="weapon-info__name">{infoWeapon.name}</Text>
					<Badge size="1" style={{ color: DAMAGE_TYPE_COLORS[infoWeapon.damageType as keyof typeof DAMAGE_TYPE_COLORS] ?? "#888" }}>
						{infoWeapon.damageType}
					</Badge>
					<Box className="weapon-col__spacer" />
					<Box className="weapon-col__toolbar">
						<button
							type="button"
							className={`weapon-chip weapon-chip--info weapon-chip--stats ${showStats ? "weapon-chip--active" : ""}`}
							onClick={() => setShowStats((value) => !value)}
							aria-pressed={showStats}
							title={showStats ? "收起参数" : "展开参数"}
						>
							参数
						</button>
						<button
							type="button"
							className={`weapon-chip weapon-chip--info weapon-chip--arc ${showArc ? "weapon-chip--active" : ""}`}
							onClick={() => setShowArc((value) => !value)}
							aria-pressed={showArc}
							title={showArc ? "收起射界示意图" : "展开射界示意图"}
						>
							射界图
						</button>
					</Box>
				</Flex>
				<Box className="weapon-col__content">
					<Box className="weapon-info__section weapon-info__section--stats">
						<Box className={`weapon-info__stats${showStats ? " weapon-info__stats--open" : ""}`}>
							{statRows}
						</Box>
					</Box>

					{currentWeapon ? (
						<>
							<Box className="weapon-info__section weapon-info__section--arc">
								<Text size="1" color="gray" className="weapon-info__section-label">射界与象限</Text>
								<QuadrantDiagram
									arc={infoWeapon.arc}
									facing={infoWeapon.facing}
									targets={infoTargeting?.validTargets ?? []}
								/>
							</Box>
							<Flex className="weapon-info__summary" gap="2" wrap="wrap">
								<Badge size="1" className={`weapon-status weapon-status--${(STATE_META[infoWeapon.statusKey] ?? STATE_META.READY).tone}`}>
									{infoWeapon.stateLabel}
								</Badge>
								{infoWeapon.reason && <Text size="1" color="amber">{infoWeapon.reason}</Text>}
								<Text size="1" color="gray">
									连射上限 {infoWeapon.burstCount}，{infoWeapon.multiTarget ? "可分配多目标" : "仅限单目标"}
								</Text>
							</Flex>
							{infoWeapon.tags.length > 0 && (
								<Flex gap="1" wrap="wrap" className="weapon-info__tags">
									{infoWeapon.tags.map((tag) => (
										<Badge key={tag} size="1" variant="soft" color="blue">{tag}</Badge>
									))}
								</Flex>
							)}
						</>
					) : (
						<Text size="1" color="gray">选择武器查看参数</Text>
					)}
				</Box>
			</Box>

			{/* 列3：目标与发数分配 */}
			<Box className="weapon-col weapon-col--targets">
				<Flex className="weapon-col__header" align="center" gap="1">
					<Swords size={12} />
					<Text size="1" weight="bold">目标</Text>
					<Text size="1" color="gray" className="weapon-col__count weapon-col__count--targets">
						{selectedTargetCount}/{currentWeapon?.multiTarget ? "∞" : "1"}，{usedShots}/{burst}
					</Text>
					<Box className="weapon-col__spacer" />
					<Box className="weapon-col__toolbar">
						{(["valid", "all"] as const).map((mode) => (
							<button
								key={mode}
								type="button"
								className={`weapon-chip ${filter === mode ? "weapon-chip--active" : ""}`}
								onClick={() => setFilter(mode)}
								aria-pressed={filter === mode}
							>
								{mode === "valid" ? "在射界内" : "全部"}
							</button>
						))}
					</Box>
				</Flex>
				<Box className="weapon-col__content target-list">
					{isLoadingTargets && (
						<Flex className="target-list__loading" align="center" justify="center" gap="2">
							<Loader2 size={14} className="spin" />
							<Text size="1" color="gray">获取目标</Text>
						</Flex>
					)}
					{!isLoadingTargets && targetRows.length === 0 && (
						<Flex className="target-list__empty" direction="column" align="center" justify="center" gap="1">
							<Crosshair size={14} />
							<Text size="1" color="gray">
								{!currentWeapon
									? "未选择武器"
									: currentWeapon.blocked
										? "武器不可用，无目标"
										: filter === "valid"
											? "射界内无目标"
											: "附近无目标"}
							</Text>
							{filter === "valid" && currentWeapon && !currentWeapon.blocked && (currentTargeting?.validTargets.length ?? 0) > 0 && (
								<button type="button" className="weapon-chip" onClick={() => setFilter("all")}>
									查看全部 {currentTargeting!.validTargets.length} 个
								</button>
							)}
						</Flex>
					)}
					{!isLoadingTargets && targetRows.map((target) => {
						const valid = isValidTarget(target);
						const shots = allocations[target.id] ?? 0;
						const selected = shots > 0;
						const others = usedShots - shots;
						const blockReason = targetBlockReason(target);
						const cannotAdd = !selected && (burstFull || !canAddTarget);
						return (
							<Box
								key={target.id}
								className={`target-row ${selected ? "target-row--selected" : ""} ${valid ? "" : "target-row--blocked"}`}
							>
								<button
									type="button"
									className="target-row__main"
									onClick={() => handleToggleTarget(target)}
									disabled={!valid || (!selected && cannotAdd)}
									title={blockReason ?? (cannotAdd ? (burstFull ? "发数已分配完" : "该武器只能选一个目标") : undefined)}
								>
									<Box className={`target-row__check ${selected ? "target-row__check--on" : ""}`} />
									<Text size="1" className="target-row__name">{target.name}</Text>
									<Text size="1" className="target-row__dist">{Math.round(target.distance)}</Text>
									{target.quadrant != null ? (
										<Text size="1" className="target-row__quadrant">{QUADRANT_LABELS[target.quadrant] ?? target.quadrant}</Text>
									) : (
										<Text size="1" className="target-row__quadrant target-row__quadrant--empty">—</Text>
									)}
								</button>
								{blockReason ? (
									<Text size="1" className="target-row__block">{blockReason}</Text>
								) : (
									<Flex className="target-row__alloc" align="center" gap="1">
										<IconButton
											size="1"
											variant="ghost"
											color="gray"
											aria-label={`${target.name} 减少一发`}
											disabled={shots === 0}
											onClick={() => adjustShots(target.id, -1)}
										>
											<Minus size={10} />
										</IconButton>
										<Text size="1" className="target-row__shots" aria-label="已分配发数">{shots}</Text>
										<IconButton
											size="1"
											variant="ghost"
											color="gray"
											aria-label={`${target.name} 增加一发`}
											disabled={burstFull || (!selected && !canAddTarget)}
											onClick={() => adjustShots(target.id, 1)}
										>
											<Plus size={10} />
										</IconButton>
										<Tooltip content="把剩余发数全部给此目标">
											<button
												type="button"
												className="target-row__max"
												disabled={burstFull || !valid}
												onClick={() => setShotsTo(target.id, others + remainingShots)}
												aria-label={`${target.name} 分配剩余发数`}
											>
												<ChevronsUp size={10} />
											</button>
										</Tooltip>
									</Flex>
								)}
							</Box>
						);
					})}
				</Box>
			</Box>

			{/* 列4：指令 */}
			<Flex className="weapon-col weapon-col--fire" direction="column">
					<Flex className="weapon-col__header" align="center" gap="1">
					{controlMode === "command" ? <Swords size={12} /> : <Eye size={12} />}
					<Text size="1" weight="bold">{controlMode === "command" ? "指令" : "查看"}</Text>
				</Flex>
				{controlMode === "view" ? (
					<Flex direction="column" gap="2" className="weapon-col__content fire-col">
						<Text size="1" color="gray">仅查看火力状态，不可下达指令</Text>
						<Flex direction="column" gap="1" className="fire-col__readonly">
							<Text size="1">可用武器 {weapons.filter((w) => !w.blocked).length}/{weapons.length}</Text>
							<Text size="1">选中武器目标 {validTargetCount}</Text>
						</Flex>
					</Flex>
				) : (
				<>
				<Flex direction="column" gap="2" className="weapon-col__content fire-col">
					<Box className="fire-col__top">
					<Box className="fire-col__meter" aria-live="polite">
						<Flex justify="between" align="baseline">
							<Text size="1" color="gray">分配</Text>
							<Text size="2" weight="bold" className={burstFull ? "fire-col__shots fire-col__shots--full" : "fire-col__shots"}>
								{usedShots}/{burst}
							</Text>
						</Flex>
						<Box className="fire-col__bar">
							<Box
								className="fire-col__bar-fill"
								style={{ width: `${burst > 0 ? Math.min(100, (usedShots / burst) * 100) : 0}%` }}
							/>
						</Box>
						<Text size="1" color="gray">
							{selectedTargetCount} 个目标{currentWeapon && !currentWeapon.multiTarget ? "（单目标）" : ""}
						</Text>
						{currentWeapon && (
							<Text size="1" color="gray">
								预计辐能 +{Math.round(usedShots * currentWeapon.fluxCost)}
							</Text>
						)}
					</Box>
					</Box>

					<Flex direction="column" gap="1" className="fire-col__actions">
						<Button
							className="fire-col-btn"
							size="2"
							variant="solid"
							color="red"
							onClick={handleFire}
							disabled={fireDisabled}
							aria-describedby="weapon-fire-reason"
							data-magnetic
						>
							<Text size="1" weight="bold">开火</Text>
						</Button>
						<Button
							className="fire-col-btn fire-col-btn--secondary"
							size="2"
							variant="soft"
							color="gray"
							onClick={handleDeviation}
							disabled={fireDisabled}
							aria-describedby="weapon-fire-reason"
							data-magnetic
						>
							<Text size="1">偏差</Text>
						</Button>
					</Flex>

					{selectedTargetCount > 0 && (
						<button type="button" className="weapon-chip fire-col__clear" onClick={clearAllocations}>
							清除分配
						</button>
					)}

					{fireReason && (
						<Flex id="weapon-fire-reason" className="fire-col__reason" gap="1" align="start" role="status">
							{fireReason.severity === "block" ? <AlertTriangle size={11} /> : <LocateFixed size={11} />}
							<Text size="1">{fireReason.text}</Text>
						</Flex>
					)}
				</Flex>
				</>
				)}
			</Flex>
		</Flex>
	);
};

interface QuadrantDiagramProps {
	arc: number;
	facing: number;
	targets: TargetInfo[];
}

/**
 * 六象限示意：外圈按目标所在护甲象限着色，内弧扇形表示射界宽度与朝向。
 * 北方为船头方向（屏幕坐标）。
 */
const QuadrantDiagram: React.FC<QuadrantDiagramProps> = React.memo(({ arc, facing, targets }) => {
	const quadrantHits = useMemo(() => {
		const counts = new Array(6).fill(0) as number[];
		for (const t of targets) {
			if (!isValidTarget(t) || t.quadrant == null) continue;
			counts[t.quadrant] += 1;
		}
		return counts;
	}, [targets]);

	const arcHalf = Math.min(180, arc / 2);
	const wedgePath = (start: number, end: number, r: number) => {
		const toXY = (deg: number) => {
			const rad = (deg * Math.PI) / 180;
			return [40 + r * Math.sin(rad), 40 - r * Math.cos(rad)];
		};
		const [x1, y1] = toXY(start);
		const [x2, y2] = toXY(end);
		const large = end - start > 180 ? 1 : 0;
		return `M 40 40 L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
	};

	return (
		<Flex gap="2" align="center" className="quadrant-diagram">
			<svg viewBox="0 0 80 80" width="72" height="72" role="img" aria-label={`射界 ${arc} 度`}>
				{QUADRANT_ORDER.map((q) => {
					const start = q * 60;
					const mid = start + 30;
					const rad = (mid * Math.PI) / 180;
					const hit = quadrantHits[q] > 0;
					return (
						<g key={q}>
							<path
								d={wedgePath(start, start + 60, 37)}
								className={`quadrant-seg ${hit ? "quadrant-seg--hit" : ""}`}
							/>
							<text
								x={40 + 28 * Math.sin(rad)}
								y={40 - 28 * Math.cos(rad) + 3}
								className={`quadrant-label ${hit ? "quadrant-label--hit" : ""}`}
								textAnchor="middle"
							>
								{QUADRANT_LABELS[q]}
							</text>
						</g>
					);
				})}
				{arc < 360 && (
					<path
						d={wedgePath(facing - arcHalf, facing + arcHalf, 37)}
						className="quadrant-arc"
					/>
				)}
				<path d="M 40 78 L 36 84 L 44 84 Z" className="quadrant-bow" transform={`rotate(${facing} 40 40)`} />
				<circle cx="40" cy="40" r="2.5" className="quadrant-center" />
			</svg>
			<Flex direction="column" gap="1" className="quadrant-legend">
				<Flex align="center" gap="1">
					<Box className="quadrant-legend__swatch quadrant-legend__swatch--hit" />
					<Text size="1" color="gray">命中象限</Text>
				</Flex>
				<Flex align="center" gap="1">
					<Box className="quadrant-legend__swatch quadrant-legend__swatch--arc" />
					<Text size="1" color="gray">射界 {arc}°</Text>
				</Flex>
				<Text size="1" color="gray">朝向 {facing}°</Text>
			</Flex>
		</Flex>
	);
});

QuadrantDiagram.displayName = "QuadrantDiagram";

export default WeaponPanel;
