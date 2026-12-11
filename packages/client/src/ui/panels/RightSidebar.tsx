/**
 * RightSidebar - 右侧栏组件
 *
 * 结构：
 * - 上侧栏：视图控制 + 战斗日志（Tab切换，横向显示）
 * - 中部拖动分隔条：上下区块比例可调
 * - 下侧栏：舰船预设 + 现实修改 + DM控制（Tab切换，仅HOST可见修改和DM控制）
 *
 * 断点（与 right-sidebar.css 保持一致）：
 * - ≥1280px：宽 22vw（208~280px），上下区块高度以拖动比例记忆
 * - <1280px：宽 200px 紧凑模式
 * - <1100px：默认整栏折叠为图标栏（宽 40px），由用户手动展开
 *
 * 窄屏手动展开时侧栏以浮层覆盖画布，不挤压视口。
 * 当前 Tab 与折叠状态记在 uiStore（store 即可跨重渲染/切换布局保持，成本最低）。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eye, FileText, Rocket, Edit, Crown, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Tooltip } from "@radix-ui/themes";
import { CollapsiblePanel, type TabConfig } from "@/ui/shared/CollapsiblePanel";
import { ViewControlSidebarPanel } from "./ViewControlSidebarPanel";
import { ShipPresetSidebarPanel } from "./ShipPresetSidebarPanel";
import { RealityEditSidebarPanel } from "./RealityEditSidebarPanel";
import { CombatLogPanel } from "./CombatLogPanel";
import { DMControlSidebarPanel } from "./DMControlSidebarPanel";
import type { SocketNetworkManager } from "@/network";
import { useGameCurrentPlayer, useGamePlayerId, useGameState } from "@/state/stores/gameStore";
import { useUIStore } from "@/state/stores/uiStore";
import "./right-sidebar.css";

interface RightSidebarProps {
	networkManager: SocketNetworkManager;
}

/** 窄屏断点：与 CSS 媒体查询一致 */
const NARROW_QUERY = "(max-width: 1100px)";

/** 上下区块最小高度（px），保证 Tab 头部与少量内容可读 */
const MIN_SECTION_HEIGHT = 72;
const DEFAULT_UPPER_RATIO = 0.5;
const MIN_UPPER_RATIO = 0.25;
const MAX_UPPER_RATIO = 0.75;

export const RightSidebar: React.FC<RightSidebarProps> = ({
	networkManager,
}) => {
	const currentPlayer = useGameCurrentPlayer();
	const playerId = useGamePlayerId();
	const gameState = useGameState();
	const isHost = currentPlayer?.role === "HOST" || gameState?.ownerId === playerId;

	const savedUpperTab = useUIStore((state) => state.rightSidebarUpperTab);
	const savedLowerTab = useUIStore((state) => state.rightSidebarLowerTab);
	const savedCollapsed = useUIStore((state) => state.rightSidebarCollapsed);
	const savedUpperRatio = useUIStore((state) => state.rightSidebarUpperRatio);
	const setActiveRightTab = useUIStore((state) => state.setActiveRightTab);
	const setRightSidebarCollapsed = useUIStore((state) => state.setRightSidebarCollapsed);
	const setRightSidebarUpperRatio = useUIStore((state) => state.setRightSidebarUpperRatio);

	const upperRef = useRef<HTMLDivElement>(null);
	const lowerRef = useRef<HTMLDivElement>(null);
	const dragRef = useRef<{ startY: number; total: number; upper: number } | null>(null);
	const [dragging, setDragging] = useState(false);

	// 窄屏默认折叠；手动展开后由 CSS 改为浮层覆盖画布
	const [viewportCollapsed, setViewportCollapsed] = useState<boolean>(
		() => typeof window !== "undefined" && !window.matchMedia(NARROW_QUERY).matches,
	);
	useEffect(() => {
		const media = window.matchMedia(NARROW_QUERY);
		const sync = () => setViewportCollapsed(!media.matches);
		media.addEventListener("change", sync);
		window.addEventListener("resize", sync);
		return () => {
			media.removeEventListener("change", sync);
			window.removeEventListener("resize", sync);
		};
	}, []);

	const railCollapsed = savedCollapsed && viewportCollapsed;

	const upperTabs: TabConfig[] = useMemo(() => [
		{
			id: "view-control",
			label: "视图",
			icon: <Eye size={14} />,
			component: <ViewControlSidebarPanel />,
			enabled: true,
		},
		{
			id: "combat-log",
			label: "日志",
			icon: <FileText size={14} />,
			component: <CombatLogPanel />,
			enabled: true,
		},
	], []);

	const lowerTabs: TabConfig[] = useMemo(() => [
		{
			id: "ship-preset",
			label: "预设",
			icon: <Rocket size={14} />,
			component: (
				<ShipPresetSidebarPanel
					networkManager={networkManager}
				/>
			),
			enabled: true,
		},
		{
			id: "reality-edit",
			label: "修改",
			icon: <Edit size={14} />,
			component: <RealityEditSidebarPanel />,
			enabled: Boolean(isHost),
		},
		{
			id: "dm-control",
			label: "DM控制",
			icon: <Crown size={14} />,
			component: (
				<DMControlSidebarPanel />
			),
			enabled: Boolean(isHost),
		},
	], [networkManager, isHost]);

	const handleCollapsedToggle = useCallback(() => {
		setViewportCollapsed(false);
		setRightSidebarCollapsed(!savedCollapsed);
	}, [savedCollapsed, setRightSidebarCollapsed]);

	// 拖动分隔条调整上下比例
	const handleDragStart = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
		const upper = upperRef.current;
		const lower = lowerRef.current;
		if (!upper || !lower) return;
		event.preventDefault();
		const upperRect = upper.getBoundingClientRect();
		const total = upperRect.height + lower.getBoundingClientRect().height + 8;
		dragRef.current = { startY: event.clientY, total, upper: upperRect.height };
		setDragging(true);
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}, []);

	const handleDragMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag) return;
		const raw = (drag.upper + event.clientY - drag.startY) / drag.total;
		const minRatio = Math.min(MIN_UPPER_RATIO, MIN_SECTION_HEIGHT / drag.total);
		const maxRatio = Math.max(MAX_UPPER_RATIO, 1 - MIN_SECTION_HEIGHT / drag.total);
		const next = Math.round(Math.min(maxRatio, Math.max(minRatio, raw)) * 100) / 100;
		if (next !== savedUpperRatio) setRightSidebarUpperRatio(next);
	}, [savedUpperRatio, setRightSidebarUpperRatio]);

	const handleDragEnd = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
		if (!dragRef.current) return;
		dragRef.current = null;
		setDragging(false);
		const target = event.currentTarget as HTMLElement;
		if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
	}, []);

	const resetRatio = useCallback(() => {
		setRightSidebarUpperRatio(DEFAULT_UPPER_RATIO);
	}, [setRightSidebarUpperRatio]);

	const railExtra = (
		<Tooltip content={railCollapsed ? "展开侧栏" : "折叠为图标栏"}>
			<button
				type="button"
				className="right-sidebar__rail-btn"
				aria-label={railCollapsed ? "展开侧栏" : "折叠为图标栏"}
				aria-expanded={!railCollapsed}
				onClick={handleCollapsedToggle}
			>
				{railCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
			</button>
		</Tooltip>
	);

	const upperRatioStyle = { "--right-sidebar-upper-ratio": String(savedUpperRatio) } as React.CSSProperties;

	if (railCollapsed) {
		return (
			<div className="right-sidebar right-sidebar--rail">
				<div className="right-sidebar__rail-head">{railExtra}</div>
				<div className="right-sidebar__rail-group">
					<CollapsiblePanel
						direction="vertical"
						tabs={upperTabs}
						activeTab={savedUpperTab}
						onTabChange={(tabId) => setActiveRightTab("upper", tabId)}
						collapsed
						showTabWhenCollapsed
						iconOnlyWhenCollapsed
					/>
				</div>
				<div className="right-sidebar__rail-group">
					<CollapsiblePanel
						direction="vertical"
						tabs={lowerTabs}
						activeTab={savedLowerTab}
						onTabChange={(tabId) => setActiveRightTab("lower", tabId)}
						collapsed
						showTabWhenCollapsed
						iconOnlyWhenCollapsed
					/>
				</div>
			</div>
		);
	}

	return (
		<div
			className={`right-sidebar ${dragging ? "right-sidebar--dragging" : ""} ${viewportCollapsed ? "right-sidebar--expanded" : ""}`}
			style={upperRatioStyle}
		>
			<div ref={upperRef} className="right-sidebar__upper">
				<CollapsiblePanel
					direction="vertical"
					tabs={upperTabs}
					activeTab={savedUpperTab}
					onTabChange={(tabId) => setActiveRightTab("upper", tabId)}
					headerExtra={railExtra}
				/>
			</div>

			<div
				className="right-sidebar__split"
				role="separator"
				aria-orientation="horizontal"
				aria-label="调整上下区块高度"
				title="拖动调整上下比例，双击复位"
				onPointerDown={handleDragStart}
				onPointerMove={handleDragMove}
				onPointerUp={handleDragEnd}
				onPointerCancel={handleDragEnd}
				onDoubleClick={resetRatio}
			/>

			<div ref={lowerRef} className="right-sidebar__lower">
				<CollapsiblePanel
					direction="vertical"
					tabs={lowerTabs}
					activeTab={savedLowerTab}
					onTabChange={(tabId) => setActiveRightTab("lower", tabId)}
				/>
			</div>
		</div>
	);
};

export default RightSidebar;
