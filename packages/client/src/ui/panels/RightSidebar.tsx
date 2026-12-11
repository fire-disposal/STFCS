/**
 * RightSidebar - 单列全高右侧栏
 *
 * 结构：
 * - 一个头部条承载视图 / 日志 / 预设 / 修改 / DM，未激活项只留图标，激活项展开名称
 * - 内容区只放当前 Tab，占满剩余高度，由面板内部滚动
 * - 收起后变成 44px 图标轨（与战斗 HUD 图标轨同尺寸），点图标直接展开到对应 Tab
 *
 * 当前 Tab 与折叠状态记在 uiStore，跨重渲染保持。
 * 窄屏不自动折叠；侧栏在文档流内，不参与 HUD 的浮层层级。
 */

import React, { useCallback, useId, useMemo, useRef } from "react";
import { Eye, FileText, Rocket, Edit, Crown, PanelRightClose, PanelRightOpen } from "lucide-react";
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

export const RightSidebar: React.FC<RightSidebarProps> = ({
	networkManager,
}) => {
	const currentPlayer = useGameCurrentPlayer();
	const playerId = useGamePlayerId();
	const gameState = useGameState();
	const isHost = currentPlayer?.role === "HOST" || gameState?.ownerId === playerId;

	const activeTab = useUIStore((state) => state.rightSidebarTab);
	const collapsed = useUIStore((state) => state.rightSidebarCollapsed);
	const setActiveTab = useUIStore((state) => state.setRightSidebarTab);
	const setCollapsed = useUIStore((state) => state.setRightSidebarCollapsed);

	const panelId = `right-sidebar-${useId().replace(/:/g, "")}`;

	const tabs: TabConfig[] = useMemo(() => [
		{
			id: "ship-preset",
			label: "预设",
			icon: <Rocket size={15} />,
			component: <ShipPresetSidebarPanel networkManager={networkManager} />,
			enabled: true,
		},
		{
			id: "view-control",
			label: "视图",
			icon: <Eye size={15} />,
			component: <ViewControlSidebarPanel />,
			enabled: true,
		},
		{
			id: "combat-log",
			label: "日志",
			icon: <FileText size={15} />,
			component: <CombatLogPanel />,
			enabled: true,
		},
		{
			id: "reality-edit",
			label: "修改",
			icon: <Edit size={15} />,
			component: <RealityEditSidebarPanel />,
			enabled: Boolean(isHost),
		},
		{
			id: "dm-control",
			label: "DM",
			icon: <Crown size={15} />,
			component: <DMControlSidebarPanel />,
			enabled: Boolean(isHost),
		},
	], [networkManager, isHost]);

	// 已访问的 Tab 保持挂载，切换不丢搜索词、滚动位置与日志跟随状态；内容区只显示当前项且不滚动
	const visitedRef = useRef(new Set<string>());
	const enabledTabs = tabs.filter((tab) => tab.enabled !== false);
	const safeTab = enabledTabs.some((tab) => tab.id === activeTab)
		? activeTab
		: enabledTabs[0]?.id ?? "";
	visitedRef.current.add(safeTab);

	const expandTo = useCallback((tabId: string) => {
		setActiveTab(tabId);
		setCollapsed(false);
	}, [setActiveTab, setCollapsed]);

	const toggleCollapsed = useCallback(() => {
		setCollapsed(!collapsed);
	}, [collapsed, setCollapsed]);

	const toggleButton = (
		<Tooltip content={collapsed ? "展开侧栏" : "收起为图标轨"}>
			<button
				type="button"
				className="right-sidebar__rail-btn right-sidebar__toggle"
				aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
				aria-expanded={!collapsed}
				onClick={toggleCollapsed}
			>
				{collapsed ? <PanelRightOpen size={15} /> : <PanelRightClose size={15} />}
			</button>
		</Tooltip>
	);

	if (collapsed) {
		return (
			<div className="right-sidebar right-sidebar--rail">
				{toggleButton}
				<div className="right-sidebar__rail-tabs" role="tablist" aria-orientation="vertical" aria-label="侧栏面板">
					{enabledTabs.map((tab) => {
						const selected = tab.id === safeTab;
						return (
							<Tooltip key={tab.id} content={tab.label}>
								<button
									type="button"
									role="tab"
									id={`${panelId}-tab-${tab.id}`}
									aria-selected={selected}
									aria-controls={`${panelId}-panel-${tab.id}`}
									tabIndex={selected ? 0 : -1}
									aria-label={tab.label}
									className={`right-sidebar__rail-tab ${selected ? "right-sidebar__rail-tab--active" : ""}`}
									onClick={() => expandTo(tab.id)}
								>
									{tab.icon}
								</button>
							</Tooltip>
						);
					})}
				</div>
			</div>
		);
	}

	return (
		<div className="right-sidebar">
			<CollapsiblePanel
				tabs={tabs}
				activeTab={safeTab}
				visitedTabs={visitedRef.current}
				onTabChange={setActiveTab}
				idBase={panelId}
				headerExtra={toggleButton}
			/>
		</div>
	);
};

export default RightSidebar;
