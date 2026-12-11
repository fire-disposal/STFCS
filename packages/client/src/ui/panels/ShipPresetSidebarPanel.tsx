/**
 * ShipPresetSidebarPanel - 舰船预设快速入口
 *
 * 侧栏只留轻量入口：搜索、最近部署的舰船、当前选中预览与部署状态、打开机库。
 * 完整筛选与船型列表、大预览、参数与挂点摘要在 HangarOverlay（portal 到 body 的大尺寸工作区）里。
 *
 * 部署沿用 deploy:token 既有语义：点“部署选中舰船”进入待部署并最小化机库，
 * 画布上再点击落点即按光标位置与朝向部署；Esc 取消待部署。不锁画布，也不改动 GamePage 协议。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Rocket, Search } from "lucide-react";
import type { InventoryToken } from "@vt/data";
import { presetShips } from "@vt/data";
import type { SocketNetworkManager } from "@/network";
import { ShipPreviewCanvas } from "./ShipPreviewCanvas";
import { notify } from "@/ui/shared/Notification";
import { useUIStore } from "@/state/stores/uiStore";
import { getGamePlayerId, useGameStore } from "@/state/stores/gameStore";
import { useGameAction } from "@/hooks/useGameAction";
import {
	HULL_SIZE_NAMES,
	HangarOverlay,
	type ShipPresetItem,
} from "./HangarOverlay";
import "./hangar-overlay.css";

const RECENT_LIMIT = 3;

function toPresetItem(t: InventoryToken, builtin: boolean): ShipPresetItem {
	return {
		id: t.$id,
		token: t,
		name: t.metadata?.name ?? t.$id.slice(-6),
		hullSize: t.spec.size,
		weaponCount: (t.spec.mounts ?? []).filter((m: { weapon?: unknown }) => m.weapon).length,
		builtin,
	};
}

interface ShipPresetSidebarPanelProps {
	networkManager: SocketNetworkManager;
}

/** 画布上实际应用的朝向：光标俯仰角按视图旋转折算，与 ShipPreviewCanvas 的“船头朝右”一致 */
function appliedHeading(mapCursorR: number | undefined, viewRotation: number): number {
	const raw = -(mapCursorR ?? 0) - viewRotation;
	const wrapped = ((raw % 360) + 360) % 360;
	return Math.round(wrapped * 100) / 100;
}

export const ShipPresetSidebarPanel: React.FC<ShipPresetSidebarPanelProps> = ({
	networkManager,
}) => {
	const { send } = useGameAction();
	const mapCursor = useUIStore((state) => state.mapCursor);
	const viewRotation = useUIStore((state) => state.viewRotation);
	const gameState = useGameStore((state) => state.state);
	// 推演结案后机库关闭部署入口
	const battleOver = !!gameState?.battleResult;

	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [searchQuery, setSearchQuery] = useState("");
	const [shipPresets, setShipPresets] = useState<ShipPresetItem[]>([]);
	// 内置武装预设来自共享数据包，离线可用，不走网络
	const builtinPresets = useMemo(
		() => (presetShips as InventoryToken[]).map((t) => toPresetItem(t, true)),
		[],
	);
	const [loading, setLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [hangarOpen, setHangarOpen] = useState(false);
	// 待部署：机库最小化，画布下一次点击即落点
	const [pendingId, setPendingId] = useState<string | null>(null);
	const [recentIds, setRecentIds] = useState<string[]>([]);
	const cursorSnapshotRef = useRef(mapCursor);
	cursorSnapshotRef.current = mapCursor;

	useEffect(() => {
		let disposed = false;
		const loadPresets = async () => {
			setLoading(true);
			let result: Awaited<ReturnType<SocketNetworkManager["getLoadout"]>> | null = null;
			try {
				result = await networkManager.getLoadout();
			} catch {
				result = null;
			}
			if (disposed) return;
			// 请求失败只影响"我的机库"分组，内置预设照常可选
			if (!result?.success || !result.loadout) {
				if (result?.error) notify.error(result.error);
				setShipPresets([]);
				setLoadError(result?.error ?? "无法读取机库存档");
			} else {
				// 玩家自己的机库条目原样展示：显式脱装/运输舰/无武器自定义配置都可直接部署
				setShipPresets(result.loadout.ships.map((t: InventoryToken) => toPresetItem(t, false)));
				setLoadError(null);
			}
			setLoading(false);
		};
		void loadPresets();
		return () => { disposed = true; };
	}, [networkManager]);

	// 机库列表 = 我的机库 + 未重名的内置预设
	const allPresets = useMemo(() => [
		...shipPresets,
		...builtinPresets.filter((builtin) => !shipPresets.some((own) => own.id === builtin.id)),
	], [shipPresets, builtinPresets]);

	// 搜索命中用于最近列表排序：命中项排在前面，附带内置预设
	const searchHits = useMemo(() => {
		const query = searchQuery.trim().toLowerCase();
		if (!query) return [];
		return allPresets.filter((preset) =>
			preset.name.toLowerCase().includes(query) ||
			HULL_SIZE_NAMES[preset.hullSize].includes(query)
		);
	}, [allPresets, searchQuery]);

	const selectedPreset = useMemo(
		() => (selectedId ? allPresets.find((p) => p.id === selectedId) ?? null : null),
		[allPresets, selectedId],
	);
	const pendingPreset = useMemo(
		() => (pendingId ? allPresets.find((p) => p.id === pendingId) ?? null : null),
		[allPresets, pendingId],
	);

	const quickList = useMemo(() => {
		const query = searchQuery.trim().toLowerCase();
		const base: ShipPresetItem[] = query
			? searchHits
			: recentIds
				.map((id) => allPresets.find((p) => p.id === id))
				.filter((p): p is ShipPresetItem => !!p);
		// 搜索或最近列表为空时按全量列表兜底，保证快捷入口始终有一条可点
		const pool = base.length > 0 ? base : allPresets;
		const result: ShipPresetItem[] = [];
		const seen = new Set<string>();
		for (const preset of pool) {
			if (seen.has(preset.id)) continue;
			seen.add(preset.id);
			result.push(preset);
			if (result.length >= RECENT_LIMIT) break;
		}
		return result;
	}, [searchQuery, searchHits, recentIds, allPresets]);

	const quickListIsRecent = !searchQuery.trim() && quickList.some((p) => recentIds.includes(p.id));

	const enterPending = useCallback((id: string | null) => {
		if (!id) {
			notify.error("请先选择舰船预设");
			return;
		}
		if (battleOver) {
			notify.error("推演已结束");
			return;
		}
		setPendingId(id);
	}, [battleOver]);

	// 画布点击：PixiCanvas 在 pointerup 时写入光标位置，Host 帧后读取并提交
	useEffect(() => {
		if (!pendingId) return;
		const handlePointerUp = (event: PointerEvent) => {
			// 只有落在 Pixi 画布上的左键才算落点，HUD/侧栏/机库按钮不部署
			if (event.button !== 0) return;
			if (!(event.target as Element | null)?.closest?.("#game-canvas-host")) return;
			requestAnimationFrame(() => {
				const preset = allPresets.find((p) => p.id === pendingId);
				if (!preset) return;
				const cursor = cursorSnapshotRef.current;
				const playerId = getGamePlayerId();
				const playerFaction = playerId ? gameState?.players?.[playerId]?.faction : undefined;
				setPendingId(null);
				setRecentIds((ids) => [preset.id, ...ids.filter((id) => id !== preset.id)].slice(0, RECENT_LIMIT));
				void send("deploy:token", {
					preset: preset.token,
					position: { x: cursor?.x ?? 0, y: cursor?.y ?? 0 },
					heading: cursor?.r ?? 0,
					faction: playerFaction ?? "preset:faction:player-alliance",
				}).catch(() => {
					// 错误已由 useGameAction 中的 notify.error 处理
				});
			});
		};
		window.addEventListener("pointerup", handlePointerUp);
		return () => window.removeEventListener("pointerup", handlePointerUp);
	}, [pendingId, allPresets, gameState, send]);

	const cancelPending = useCallback(() => {
		setPendingId(null);
	}, []);

	useEffect(() => {
		if (!pendingId) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setPendingId(null);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [pendingId]);

	// 机库打开时 Esc 关闭（待部署最小化态由 HangarOverlay 自行处理）
	useEffect(() => {
		if (!hangarOpen || pendingId) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setHangarOpen(false);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [hangarOpen, pendingId]);

	const handleSelect = useCallback((id: string) => {
		setSelectedId(id);
		setPendingId(null);
	}, []);

	const handleQuickSelect = useCallback((preset: ShipPresetItem) => {
		setSelectedId(preset.id);
	}, []);

	const openHangar = useCallback(() => {
		setHangarOpen(true);
	}, []);

	const closeHangar = useCallback(() => {
		setHangarOpen(false);
		setPendingId(null);
	}, []);

	const restoreHangar = useCallback(() => {
		setPendingId(null);
		setHangarOpen(true);
	}, []);

	const deployNow = useCallback(() => {
		if (!selectedPreset) {
			notify.error("请先选择舰船预设");
			return;
		}
		enterPending(selectedPreset.id);
	}, [enterPending, selectedPreset]);

	const cursorLabel = mapCursor
		? `X ${Math.round(mapCursor.x)} Y ${Math.round(mapCursor.y)} 朝向 ${appliedHeading(mapCursor.r, viewRotation)}°`
		: "画布上暂无落点";
	const cursorHeading = appliedHeading(mapCursor?.r, viewRotation);

	const renderQuickRow = (preset: ShipPresetItem) => {
		const isSelected = selectedId === preset.id && !pendingId;
		return (
			<button
				key={preset.id}
				type="button"
				className={`ship-preset-quick__row ${isSelected ? "ship-preset-quick__row--selected" : ""}`}
				aria-pressed={isSelected}
				onClick={() => handleQuickSelect(preset)}
			>
				<ShipPreviewCanvas token={preset.token} size={30} selected={isSelected} />
				<span className="ship-preset-quick__row-text">
					<span className="ship-preset-quick__row-name">{preset.name}</span>
					<span className="ship-preset-quick__row-sub">
						{HULL_SIZE_NAMES[preset.hullSize]} {preset.weaponCount} 挂点
					</span>
				</span>
			</button>
		);
	};

	return (
		<>
			<div className="ship-preset-quick">
				<div className="ship-preset-quick__top">
					<label className="ship-preset-quick__search">
						<Search size={12} />
						<input
							type="search"
							value={searchQuery}
							onChange={(event) => setSearchQuery(event.target.value)}
							placeholder="搜索舰船"
							aria-label="搜索舰船"
						/>
					</label>
					<button
						type="button"
						className="ship-preset-quick__open"
						onClick={openHangar}
						aria-haspopup="dialog"
					>
						打开机库
					</button>
				</div>

				<div className="ship-preset-quick__list">
					{quickList.length === 0 ? (
						<div className="ship-preset-quick__empty">
							{loading ? "正在读取机库存档" : "没有可部署的舰船"}
						</div>
					) : (
						<>
							<div className="ship-preset-quick__label">
								{searchQuery.trim() ? "搜索命中" : quickListIsRecent ? "最近部署" : "内置预设"}
							</div>
							{quickList.map(renderQuickRow)}
						</>
					)}
				</div>

				<div className="ship-preset-quick__preview">
					{selectedPreset ? (
						<>
							<ShipPreviewCanvas token={selectedPreset.token} size={72} selected />
							<div className="ship-preset-quick__preview-text">
								<span className="ship-preset-quick__preview-name">{selectedPreset.name}</span>
								<span className="ship-preset-quick__preview-meta">
									{HULL_SIZE_NAMES[selectedPreset.hullSize]} {selectedPreset.weaponCount} 挂点
								</span>
								<span className="ship-preset-quick__preview-meta">{cursorLabel}</span>
							</div>
						</>
					) : (
						<div className="ship-preset-quick__empty">未选择舰船</div>
					)}
				</div>

				<div className="ship-preset-quick__state" role="status">
					{pendingPreset ? (
						<span className="ship-preset-quick__state--pending">
							待部署 {pendingPreset.name}，在画布上点击落点，Esc 取消
						</span>
					) : battleOver ? (
						<span className="ship-preset-quick__state--warn">推演已结束，无法部署</span>
					) : loadError ? (
						<span className="ship-preset-quick__state--warn">我的机库不可用，内置预设仍可部署</span>
					) : null}
				</div>

				<div className="ship-preset-quick__actions">
					{pendingPreset ? (
						<button type="button" className="ship-preset-quick__deploy ship-preset-quick__deploy--cancel" onClick={cancelPending}>
							取消部署
						</button>
					) : (
						<button
							type="button"
							className="ship-preset-quick__deploy"
							disabled={!selectedPreset || battleOver}
							onClick={deployNow}
						>
							<Rocket size={12} />
							<span>{battleOver ? "推演已结束" : "部署选中舰船"}</span>
						</button>
					)}
					<button type="button" className="ship-preset-quick__deploy ship-preset-quick__deploy--ghost" onClick={openHangar}>
						大尺寸机库
					</button>
				</div>
			</div>

			{hangarOpen && createPortal(
				<HangarOverlay
					presets={allPresets}
					loading={loading}
					selectedId={selectedId}
					onSelect={handleSelect}
					// 自侧栏“部署选中舰船”进入的待部署，机库一开始就是最小化条
					minimized={!!pendingPreset}
					onDeploy={deployNow}
					onMinimize={closeHangar}
					onRestore={restoreHangar}
					pendingName={pendingPreset?.name ?? null}
					pendingCursor={
						mapCursor ? { x: mapCursor.x, y: mapCursor.y } : null
					}
					onCancelPending={closeHangar}
					battleOver={battleOver}
				/>,
				document.body,
			)}
		</>
	);
};

export default ShipPresetSidebarPanel;
