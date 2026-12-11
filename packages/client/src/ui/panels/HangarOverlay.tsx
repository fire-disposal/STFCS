/**
 * HangarOverlay - 机库大尺寸工作区
 *
 * 由 ShipPresetSidebarPanel 打开并用 portal 渲染到 body：
 * - 约 90vw x 84vh 的固定容器，不是 Dialog；不锁滚动、不做焦点陷阱，机库外地图照常可达
 * - 左列筛选与按船型分组的船型列表，中列大预览，右列参数 / 挂点摘要与部署
 * - 部署沿用 deploy:token 的既有语义：先进入待部署状态并最小化机库，再在画布上点击落点
 * - 只做本机界面状态，不与房间同步
 */

import React, { useEffect, useMemo, useState } from "react";
import { Rocket, X, Search, AlertTriangle, Crosshair, Ship } from "lucide-react";
import type { HullSize, InventoryToken, MountSpec, WeaponSpec } from "@vt/data";
import { UI_CONFIG } from "@/config/constants";
import { ShipPreviewCanvas } from "./ShipPreviewCanvas";

export type HangarSidebarDensity = "compact" | "regular" | "spacious";

export interface ShipPresetItem {
	id: string;
	token: InventoryToken;
	name: string;
	hullSize: HullSize;
	weaponCount: number;
	/** 内置武装预设（与玩家自己的机库条目区分展示） */
	builtin: boolean;
}

interface HangarOverlayProps {
	presets: ShipPresetItem[];
	loading: boolean;
	selectedId: string | null;
	onSelect: (id: string) => void;
	/** 已进入待部署：最小化为悬浮提示，直到用户取消或完成部署 */
	minimized: boolean;
	/** 底栏“部署选中舰船”：进入待部署并最小化 */
	onDeploy: () => void;
	/** 关闭机库（不带部署） */
	onMinimize: () => void;
	/** 从最小化条回到机库，保留待部署 */
	onRestore: () => void;
	/** 待部署中的舰船名与画布光标位置（仅在最小化时展示） */
	pendingName: string | null;
	pendingCursor: { x: number; y: number } | null;
	/** 退出待部署并关闭机库 */
	onCancelPending: () => void;
	battleOver: boolean;
}

export const HULL_SIZE_ORDER: HullSize[] = ["FRIGATE", "DESTROYER", "CRUISER", "CAPITAL"];

export const HULL_SIZE_NAMES: Record<HullSize, string> = {
	FRIGATE: "护卫舰",
	DESTROYER: "驱逐舰",
	CRUISER: "巡洋舰",
	CAPITAL: "主力舰",
};

const SHIP_CLASS_NAMES: Record<string, string> = {
	STRIKE: "打击",
	ASSAULT: "突击",
	COMBAT: "战斗",
	SUPPORT: "支援",
	HEAVY: "重型",
	CARRIER: "航母",
	BATTLESHIP: "战列",
};

const DAMAGE_TYPE_NAMES: Record<string, string> = {
	KINETIC: "动能",
	HIGH_EXPLOSIVE: "高爆",
	ENERGY: "能量",
	FRAGMENTATION: "破片",
};

const SLOT_SIZE_LABELS: Record<string, string> = {
	SMALL: "小",
	MEDIUM: "中",
	LARGE: "大",
};

/** 把挂点列表折成可展示的武器行，只读 spec，不改动原数据 */
export function summarizeMounts(preset: ShipPresetItem | null) {
	const mounts = preset?.token.spec.mounts ?? [];
	let weaponCount = 0;
	let rangeMax = 0;
	let dpsLike = 0;
	for (const mount of mounts) {
		const weapon = mount.weapon?.spec;
		if (!weapon) continue;
		weaponCount += 1;
		rangeMax = Math.max(rangeMax, weapon.range);
		const burst = weapon.burstCount ?? 1;
		const cooldown = weapon.cooldown && weapon.cooldown > 0 ? weapon.cooldown : 1;
		dpsLike += (weapon.damage * burst * (weapon.projectilesPerShot ?? 1)) / cooldown;
	}
	return { mounts, weaponCount, rangeMax, dpsLike };
}

function formatNumber(value: number | undefined, digits = 1): string {
	if (value === undefined || Number.isNaN(value)) return "—";
	return Number.isInteger(value) ? String(value) : value.toFixed(digits);
}

function colorForDamage(damageType: string): string {
	return UI_CONFIG.COLORS.DAMAGE_TYPE[damageType as keyof typeof UI_CONFIG.COLORS.DAMAGE_TYPE] ?? "#8ba4c7";
}

function mountLabel(mount: MountSpec, index: number): string {
	return mount.displayName ?? mount.id ?? `挂点 ${index + 1}`;
}

const HangarMountRow: React.FC<{ mount: MountSpec; index: number }> = ({ mount, index }) => {
	const weapon: WeaponSpec | undefined = mount.weapon?.spec;
	return (
		<div className="hangar-overlay__mount">
			<span className="hangar-overlay__mount-id">{mount.id}</span>
			<span className="hangar-overlay__mount-size">{SLOT_SIZE_LABELS[mount.size] ?? mount.size}</span>
			<span
				className={`hangar-overlay__mount-weapon ${weapon ? "" : "hangar-overlay__mount-weapon--empty"}`}
				title={weapon ? mountLabel(mount, index) : "空挂点"}
			>
				{weapon ? mountLabel(mount, index) : "空挂点"}
			</span>
			{weapon && (
				<span className="hangar-overlay__mount-damage">
					<span
						className="hangar-overlay__mount-dot"
						style={{ background: colorForDamage(weapon.damageType) }}
					/>
					{DAMAGE_TYPE_NAMES[weapon.damageType] ?? weapon.damageType}
					<span>{formatNumber(weapon.damage, 0)}</span>
					<span>{formatNumber(weapon.range, 0)}</span>
				</span>
			)}
		</div>
	);
};

export const HangarOverlay: React.FC<HangarOverlayProps> = ({
	presets,
	loading,
	selectedId,
	onSelect,
	minimized,
	onDeploy,
	onMinimize,
	onRestore,
	pendingName,
	pendingCursor,
	onCancelPending,
	battleOver,
}) => {
	const [searchQuery, setSearchQuery] = useState("");
	const [filterSize, setFilterSize] = useState<HullSize | "all">("all");

	const selected = useMemo(
		() => (selectedId ? presets.find((preset) => preset.id === selectedId) ?? null : null),
		[presets, selectedId],
	);

	// 内置预设与玩家机库重名的条目已在机库里展示，不重复
	const visiblePresets = useMemo(() => {
		const seen = new Set<string>();
		const query = searchQuery.trim().toLowerCase();
		return presets.filter((preset) => {
			if (seen.has(preset.id)) return false;
			seen.add(preset.id);
			if (filterSize !== "all" && preset.hullSize !== filterSize) return false;
			if (!query) return true;
			return (
				preset.name.toLowerCase().includes(query) ||
				HULL_SIZE_NAMES[preset.hullSize]?.includes(query) ||
				SHIP_CLASS_NAMES[preset.token.spec.class]?.includes(query)
			);
		});
	}, [presets, searchQuery, filterSize]);

	const groups = useMemo(() => HULL_SIZE_ORDER.map((size) => ({
		size,
		items: visiblePresets.filter((preset) => preset.hullSize === size),
	})).filter((group) => group.items.length > 0), [visiblePresets]);

	const summary = useMemo(() => summarizeMounts(selected), [selected]);

	useEffect(() => {
		if (!minimized) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") onCancelPending();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [minimized, onCancelPending]);

	if (minimized) {
		return (
			<div className="hangar-overlay hangar-overlay--docked" role="status" aria-live="polite">
				<div className="hangar-overlay__frame hangar-overlay__frame--docked">
					<div className="hangar-overlay__pending-icon">
						<Crosshair size={14} />
					</div>
					<span className="hangar-overlay__pending-label">待部署</span>
					<span className="hangar-overlay__pending-name">{pendingName ?? "未选择舰船"}</span>
					<span className="hangar-overlay__pending-sep">|</span>
					<span className="hangar-overlay__pending-hint">在画布上点击落点部署</span>
					<span className="hangar-overlay__pending-cursor">
						{pendingCursor ? `X ${Math.round(pendingCursor.x)} Y ${Math.round(pendingCursor.y)}` : "X — Y —"}
					</span>
					<button type="button" className="hangar-overlay__pending-cancel" onClick={onRestore}>
						返回机库
					</button>
					<button type="button" className="hangar-overlay__pending-cancel" onClick={onCancelPending}>
						取消部署
					</button>
				</div>
			</div>
		);
	}

	const spec = selected?.token.spec;
	const deployDisabled = !selected || battleOver;

	return (
		<div className="hangar-overlay" role="dialog" aria-modal="false" aria-label="机库">
			<div className="hangar-overlay__frame">
				<div className="hangar-overlay__head">
					<div className="hangar-overlay__title">
						<span className="hangar-overlay__title-label">Hangar</span>
						<span className="hangar-overlay__title-name">机库</span>
					</div>
					<span className="hangar-overlay__meta">
						{visiblePresets.length} / {presets.length} 艘
					</span>
					<button
						type="button"
						className="hangar-overlay__close"
						aria-label="关闭机库"
						onClick={onCancelPending}
					>
						<X size={15} />
					</button>
				</div>

				{selected && (
					<div className="hangar-overlay__pending">
						<Rocket size={13} className="hangar-overlay__pending-icon" />
						<span className="hangar-overlay__pending-name">{selected.name}</span>
						<span className="hangar-overlay__pending-sep">|</span>
						<span className="hangar-overlay__pending-hint">
							选中后点部署进入待部署，再在画布上点击落点
						</span>
						{pendingCursor && (
							<span className="hangar-overlay__pending-cursor">
								X {Math.round(pendingCursor.x)} Y {Math.round(pendingCursor.y)}
							</span>
						)}
					</div>
				)}

				<div className="hangar-overlay__body">
					<div className="hangar-overlay__col">
						<div className="hangar-overlay__filters">
							<label className="hangar-overlay__search">
								<Search size={12} />
								<input
									type="search"
									value={searchQuery}
									onChange={(event) => setSearchQuery(event.target.value)}
									placeholder="搜索舰船"
									aria-label="搜索舰船"
								/>
							</label>
							<div className="hangar-overlay__size-tabs" role="group" aria-label="按船型筛选">
								<button
									type="button"
									className={`hangar-overlay__size-tab ${filterSize === "all" ? "hangar-overlay__size-tab--active" : ""}`}
									aria-pressed={filterSize === "all"}
									onClick={() => setFilterSize("all")}
								>
									全部
								</button>
								{HULL_SIZE_ORDER.map((size) => (
									<button
										key={size}
										type="button"
										className={`hangar-overlay__size-tab ${filterSize === size ? "hangar-overlay__size-tab--active" : ""}`}
										aria-pressed={filterSize === size}
										onClick={() => setFilterSize(size)}
									>
										{HULL_SIZE_NAMES[size]}
									</button>
								))}
							</div>
						</div>

						<div className="hangar-overlay__list">
							{loading && presets.length === 0 && (
								<div className="hangar-overlay__empty-note">正在读取机库存档</div>
							)}
							{!loading && presets.length === 0 && (
								<div className="hangar-overlay__empty-note">没有可部署的舰船，先在舰船工坊保存预设</div>
							)}
							{!loading && presets.length > 0 && groups.length === 0 && (
								<div className="hangar-overlay__empty-note">没有匹配筛选条件的舰船</div>
							)}
							{groups.map((group) => (
								<div key={group.size} className="hangar-overlay__group">
									<div className="hangar-overlay__group-head">
										{HULL_SIZE_NAMES[group.size]}
										<span className="hangar-overlay__group-count">{group.items.length}</span>
									</div>
									{group.items.map((preset) => {
										const isSelected = preset.id === selectedId;
										return (
											<button
												key={preset.id}
												type="button"
												aria-pressed={isSelected}
												onClick={() => onSelect(preset.id)}
												className={`hangar-overlay__row ${isSelected ? "hangar-overlay__row--selected" : ""}`}
											>
												<ShipPreviewCanvas token={preset.token} size={36} selected={isSelected} />
												<span className="hangar-overlay__row-text">
													<span className="hangar-overlay__row-name">{preset.name}</span>
													<span className="hangar-overlay__row-sub">
														{SHIP_CLASS_NAMES[preset.token.spec.class] ?? preset.token.spec.class}
														{preset.builtin ? " 内置预设" : " 我的机库"}
													</span>
												</span>
												<span className="hangar-overlay__row-count">{preset.weaponCount}</span>
											</button>
										);
									})}
								</div>
							))}
						</div>
					</div>

					<div className="hangar-overlay__col">
						<div className="hangar-overlay__preview">
							<div className="hangar-overlay__preview-grid" />
							<div className="hangar-overlay__preview-axis" />
							{selected ? (
								<ShipPreviewCanvas token={selected.token} size={360} selected />
							) : (
								<div className="hangar-overlay__preview-placeholder">
									<Ship size={28} />
									<span>{presets.length === 0 && loading ? "正在读取机库存档" : "在左侧选择一艘舰船"}</span>
								</div>
							)}
							{selected && (
								<div className="hangar-overlay__preview-caption">
									<span className="hangar-overlay__preview-name">{selected.name}</span>
									<span>{HULL_SIZE_NAMES[selected.hullSize]}</span>
									<span>{SHIP_CLASS_NAMES[selected.token.spec.class] ?? selected.token.spec.class}</span>
									<span>
										{selected.token.spec.width ?? 30} x {selected.token.spec.length ?? 50}
									</span>
								</div>
							)}
						</div>
					</div>

					<div className="hangar-overlay__col">
						<div className="hangar-overlay__scroll">
							{selected && spec ? (
								<>
									<div className="hangar-overlay__section">
										<div className="hangar-overlay__section-title">参数</div>
										<div className="hangar-overlay__stats">
											<div className="hangar-overlay__stat">
												<span className="hangar-overlay__stat-label">结构</span>
												<span className="hangar-overlay__stat-value">{spec.maxHitPoints}</span>
											</div>
											<div className="hangar-overlay__stat">
												<span className="hangar-overlay__stat-label">象限装甲上限</span>
												<span className="hangar-overlay__stat-value">{spec.armorMaxPerQuadrant}</span>
											</div>
											<div className="hangar-overlay__stat">
												<span className="hangar-overlay__stat-label">最高航速</span>
												<span className="hangar-overlay__stat-value">{formatNumber(spec.maxSpeed)}</span>
											</div>
											<div className="hangar-overlay__stat">
												<span className="hangar-overlay__stat-label">最大转向</span>
												<span className="hangar-overlay__stat-value">{formatNumber(spec.maxTurnRate)}</span>
											</div>
											<div className="hangar-overlay__stat">
												<span className="hangar-overlay__stat-label">辐能容量</span>
												<span className="hangar-overlay__stat-value">{formatNumber(spec.fluxCapacity, 0)}</span>
											</div>
											<div className="hangar-overlay__stat">
												<span className="hangar-overlay__stat-label">护盾弧度</span>
												<span className="hangar-overlay__stat-value">{formatNumber(spec.shield?.arc, 0)}</span>
											</div>
											<div className="hangar-overlay__stat">
												<span className="hangar-overlay__stat-label">武器射程</span>
												<span className="hangar-overlay__stat-value">{summary.rangeMax ? formatNumber(summary.rangeMax, 0) : "—"}</span>
											</div>
											<div className="hangar-overlay__stat">
												<span className="hangar-overlay__stat-label">挂点 / 已装</span>
												<span className="hangar-overlay__stat-value">
													{summary.mounts.length} / {summary.weaponCount}
												</span>
											</div>
										</div>
									</div>

									<div className="hangar-overlay__section">
										<div className="hangar-overlay__section-title">挂点</div>
										{summary.mounts.length === 0 ? (
											<div className="hangar-overlay__empty-note">该配置没有挂点</div>
										) : (
											summary.mounts.map((mount, index) => (
												<HangarMountRow key={`${mount.id}-${index}`} mount={mount} index={index} />
											))
										)}
									</div>
								</>
							) : (
								<div className="hangar-overlay__empty-note">选中舰船后显示参数与挂点摘要</div>
							)}

							{battleOver && (
								<div className="hangar-overlay__notice">
									<AlertTriangle size={13} />
									<span>推演已结束，无法再部署舰船</span>
								</div>
							)}
						</div>

						<div className="hangar-overlay__footer">
							<span className="hangar-overlay__footer-status">
								{selected ? `已选 ${selected.name}，落点取画布光标` : "尚未选择舰船"}
							</span>
							<button
								type="button"
								className="hangar-overlay__deploy"
								disabled={deployDisabled}
								onClick={onDeploy}
								aria-disabled={deployDisabled}
							>
								<Rocket size={13} />
								<span>{battleOver ? "推演已结束" : "部署选中舰船"}</span>
							</button>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
};

export default HangarOverlay;
