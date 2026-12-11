/**
 * 底部战斗面板 - 横向长条布局，6个Tab
 *
 * - 当前 Tab 记在 uiStore（activeBottomTab），切换布局/重渲染不丢
 * - 窄屏 Tab 横向滚动；折叠时显示当前 Tab 与折叠提示
 * - 折叠只隐藏内容，已访问 Tab 保持挂载，展开后状态不丢
 */

import React, { useState, useEffect, useCallback, useRef } from "react";
import { ChevronUp, ChevronDown } from "lucide-react";
import { Box, Flex, IconButton, Text, Tooltip } from "@radix-ui/themes";
import { useUIStore } from "@/state/stores/uiStore";
import "./battle-panel.css";

export interface TabConfig {
	id: string;
	label: string;
	icon: React.ReactNode;
	component: React.ReactNode;
	enabled?: boolean;
	/** 未读/未保存等提示 */
	hint?: string;
}

export interface BattlePanelProps {
	tabs: TabConfig[];
}

export const BattlePanel: React.FC<BattlePanelProps> = ({ tabs }) => {
	const [collapsed, setCollapsed] = useState(false);
	const activeTab = useUIStore((state) => state.activeBottomTab);
	const setActiveTab = useUIStore((state) => state.setActiveBottomTab);
	const tabsRef = useRef<HTMLDivElement>(null);

	const enabledTabs = tabs.filter((tab) => tab.enabled !== false);
	const safeActiveTab = enabledTabs.some((tab) => tab.id === activeTab) ? activeTab : enabledTabs[0]?.id || "";
	const [mountedTabs, setMountedTabs] = useState<Set<string>>(() => new Set(safeActiveTab ? [safeActiveTab] : []));

	useEffect(() => {
		if (!safeActiveTab) return;
		setMountedTabs((prev) => (prev.has(safeActiveTab) ? prev : new Set(prev).add(safeActiveTab)));
	}, [safeActiveTab]);

	// 键盘左右切换（含 Home/End），并滚动到可见
	const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const index = enabledTabs.findIndex((tab) => tab.id === safeActiveTab);
		const from = Math.max(index, 0);
		let target: TabConfig | undefined;
		if (event.key === "ArrowRight") target = enabledTabs[(from + 1) % enabledTabs.length];
		else if (event.key === "ArrowLeft") target = enabledTabs[(from - 1 + enabledTabs.length) % enabledTabs.length];
		else if (event.key === "Home") target = enabledTabs[0];
		else if (event.key === "End") target = enabledTabs[enabledTabs.length - 1];
		if (!target) return;
		event.preventDefault();
		setActiveTab(target.id);
		const trigger = tabsRef.current?.querySelector<HTMLElement>(`[data-tab-id="${target.id}"]`);
		trigger?.focus();
		trigger?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [enabledTabs, safeActiveTab, setActiveTab]);

	const currentTab = enabledTabs.find((tab) => tab.id === safeActiveTab);
	const hintedTabs = enabledTabs.filter((tab) => tab.id !== safeActiveTab && tab.hint);

	return (
		<Box className={`battle-bar ${collapsed ? "battle-bar--collapsed" : ""}`}>
			<Flex className="battle-bar__header" align="center" gap="2">
				<Tooltip content={collapsed ? "展开面板" : "折叠面板"}>
					<IconButton
						variant="ghost"
						size="1"
						onClick={() => setCollapsed(!collapsed)}
						data-magnetic
						aria-expanded={!collapsed}
						aria-label={collapsed ? "展开战斗面板" : "折叠战斗面板"}
					>
						{collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
					</IconButton>
				</Tooltip>

				{collapsed && (
					<Text size="1" className="battle-bar__collapsed-label">
						{currentTab ? `${currentTab.label}（已折叠）` : "战斗面板"}
					</Text>
				)}
				{collapsed && hintedTabs.length > 0 && (
					<Tooltip content={hintedTabs.map((tab) => `${tab.label}：${tab.hint}`).join("；")}>
						<Text size="1" className="battle-bar__collapsed-hint">有未读提示</Text>
					</Tooltip>
				)}
				{collapsed && (
					<Text size="1" className="battle-bar__collapsed-reason">
						展开后继续上次的 Tab 与内容状态
					</Text>
				)}

				{!collapsed && (
					<div
						ref={tabsRef}
						className="battle-bar__tabs"
						role="tablist"
						aria-label="战斗面板标签"
						onKeyDown={handleKeyDown}
					>
						{enabledTabs.map((tab) => {
							const tooltip = tab.hint ? `${tab.label}（${tab.hint}）` : tab.label;
							const isActive = tab.id === safeActiveTab;
							return (
								<Tooltip key={tab.id} content={tooltip}>
									<button
										type="button"
										role="tab"
										data-tab-id={tab.id}
										data-state={isActive ? "active" : "inactive"}
										tabIndex={isActive ? 0 : -1}
										aria-selected={isActive}
										aria-label={tooltip}
										className="battle-bar__tab"
										data-magnetic
										onClick={() => setActiveTab(tab.id)}
									>
										{tab.icon}
										<Text size="1" className="battle-bar__tab-label">{tab.label}</Text>
										{tab.hint && <span className="battle-bar__tab-hint" />}
									</button>
								</Tooltip>
							);
						})}
					</div>
				)}
			</Flex>

			<Box className="battle-bar__content">
				{enabledTabs.filter((tab) => mountedTabs.has(tab.id) || tab.id === safeActiveTab).map((tab) => (
					<div
						key={tab.id}
						className="battle-bar__pane"
						hidden={safeActiveTab !== tab.id || collapsed}
					>
						{tab.component}
					</div>
				))}
			</Box>
		</Box>
	);
};

export default BattlePanel;
