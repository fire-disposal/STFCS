/**
 * CollapsiblePanel - 可复用折叠面板组件
 *
 * 支持：
 * - horizontal（底部栏） / vertical（右侧栏、顶部栏）
 * - 多Tab切换，Tab 超出时横向滚动，键盘左右（纵向为上下）切换
 * - 折叠/展开；折叠时可保留 Tab 图标 + tooltip，或只显示当前 Tab 与折叠提示
 * - 当前 Tab / 折叠状态可受控（activeTab、collapsed），也可非受控（defaultTab、defaultCollapsed）
 * - 展开时只渲染当前 Tab，其余已访问 Tab 保持挂载但隐藏，切换不丢状态
 */

import React, { useCallback, useRef, useState } from "react";
import { Flex, Box, Text, IconButton, Tooltip } from "@radix-ui/themes";
import { ChevronUp, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import "./collapsible-panel.css";

export interface TabConfig {
	id: string;
	label: string;
	icon?: React.ReactNode;
	component: React.ReactNode;
	enabled?: boolean;
	badge?: React.ReactNode;
	/** 未读/未保存等提示，显示小红点并写入 tooltip */
	hint?: string;
}

export interface CollapsiblePanelProps {
	direction: "horizontal" | "vertical";
	tabs: TabConfig[];
	defaultTab?: string;
	/** 受控当前 Tab */
	activeTab?: string;
	onTabChange?: (tabId: string) => void;
	defaultCollapsed?: boolean;
	/** 受控折叠状态 */
	collapsed?: boolean;
	onCollapsedChange?: (collapsed: boolean) => void;
	className?: string;
	position?: "top" | "bottom";
	/** 折叠时是否保留 Tab 列表（图标 + tooltip） */
	showTabWhenCollapsed?: boolean;
	/** 折叠但保留 Tab 时是否只显示图标 */
	iconOnlyWhenCollapsed?: boolean;
	/** 折叠时显示当前 Tab 与未读数量摘要 */
	collapsedSummary?: boolean;
	/** 折叠原因/提示，显示在折叠标题旁 */
	collapsedHint?: string;
	collapsible?: boolean;
	/** 头部附加控件（如右侧栏宽度切换） */
	headerExtra?: React.ReactNode;
}

export const CollapsiblePanel: React.FC<CollapsiblePanelProps> = ({
	direction,
	tabs,
	defaultTab,
	activeTab: activeTabProp,
	onTabChange,
	defaultCollapsed = false,
	collapsed: collapsedProp,
	onCollapsedChange,
	className = "",
	position = "bottom",
	showTabWhenCollapsed = false,
	iconOnlyWhenCollapsed = false,
	collapsedSummary = false,
	collapsedHint,
	collapsible = true,
	headerExtra,
}) => {
	const [collapsedState, setCollapsedState] = useState(defaultCollapsed);
	const collapsed = collapsedProp ?? collapsedState;
	const [tabState, setTabState] = useState(defaultTab || tabs[0]?.id || "");
	const activeTab = activeTabProp ?? tabState;

	const tabsRef = useRef<HTMLDivElement>(null);
	const visitGateRef = useRef("");

	const enabledTabs = tabs.filter((tab) => tab.enabled !== false);
	const safeActiveTab = enabledTabs.some((tab) => tab.id === activeTab)
		? activeTab
		: enabledTabs[0]?.id || "";
	const currentTab = enabledTabs.find((tab) => tab.id === safeActiveTab);
	const hintedTabs = enabledTabs.filter((tab) => tab.hint);

	const setCollapsed = useCallback((next: boolean) => {
		setCollapsedState(next);
		onCollapsedChange?.(next);
	}, [onCollapsedChange]);

	const selectTab = useCallback((tabId: string) => {
		setTabState(tabId);
		onTabChange?.(tabId);
	}, [onTabChange]);

	const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
		const nextKey = direction === "horizontal" ? "ArrowRight" : "ArrowDown";
		const prevKey = direction === "horizontal" ? "ArrowLeft" : "ArrowUp";
		if (event.key === "Escape") {
			(event.target as HTMLElement).blur();
			return;
		}
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		if (event.key !== nextKey && event.key !== prevKey) return;
		event.preventDefault();
		const index = enabledTabs.findIndex((tab) => tab.id === safeActiveTab);
		const step = event.key === nextKey ? 1 : -1;
		const next = enabledTabs[(Math.max(index, 0) + step + enabledTabs.length) % enabledTabs.length];
		if (!next) return;
		selectTab(next.id);
		const trigger = tabsRef.current?.querySelector<HTMLElement>(`[data-tab-id="${next.id}"]`);
		trigger?.focus();
		trigger?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [direction, enabledTabs, safeActiveTab, selectTab]);

	// 已访问 Tab 保持挂载：渲染期间同步记录，避免首帧内容为空
	const visitedTabsRef = useRef<Set<string>>(new Set());
	if (visitGateRef.current !== safeActiveTab) {
		visitGateRef.current = safeActiveTab;
		visitedTabsRef.current.add(safeActiveTab);
	}

	const collapseIcon =
		direction === "horizontal"
			? collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />
			: collapsed ? <ChevronLeft size={14} /> : <ChevronRight size={14} />;

	const collapseTooltip =
		direction === "horizontal"
			? collapsed ? "展开面板" : "折叠面板"
			: collapsed ? "展开侧栏" : "折叠侧栏";

	const isVertical = direction === "vertical";
	const isTopPanel = position === "top";
	const keepTabs = collapsed && showTabWhenCollapsed;
	const hintedText = hintedTabs.map((tab) => `${tab.label}：${tab.hint}`).join("；");

	const summaryLabel = (
		<div className="collapsible-panel__collapsed-label">
			{currentTab?.icon && <span className="collapsible-panel__collapsed-icon">{currentTab.icon}</span>}
			<Text size="1" className="collapsible-panel__collapsed-text">
				{currentTab ? (collapsedSummary ? `${currentTab.label || "面板"}已折叠` : currentTab.label || "面板") : "无可用面板"}
			</Text>
			{hintedTabs.length > 0 && (
				<Tooltip content={hintedText}>
					<span className="collapsible-panel__hint-dot" aria-label={hintedText} />
				</Tooltip>
			)}
			{collapsedHint && (
				<Text size="1" className="collapsible-panel__collapsed-hint">{collapsedHint}</Text>
			)}
		</div>
	);

	const header = (
		<Flex
			className={`collapsible-panel__header collapsible-panel__header--${direction}`}
			align="center"
			gap="2"
		>
			{collapsible && (
				<Tooltip content={collapseTooltip}>
					<IconButton
						size="1"
						variant="ghost"
						onClick={() => setCollapsed(!collapsed)}
						className="collapsible-panel__collapse-btn"
						aria-expanded={!collapsed}
						aria-label={collapseTooltip}
					>
						{collapseIcon}
					</IconButton>
				</Tooltip>
			)}

			{!collapsed || keepTabs ? (
				<div
					ref={tabsRef}
					className={`collapsible-panel__tabs collapsible-panel__tabs--${direction}`}
					role="presentation"
					onKeyDown={handleKeyDown}
				>
					{enabledTabs.map((tab) => {
						const label = tab.label || "面板";
						const tooltip = tab.hint ? `${label}（${tab.hint}）` : label;
						return (
							<Tooltip key={tab.id} content={tooltip}>
								<button
									type="button"
									data-tab-id={tab.id}
									data-state={tab.id === safeActiveTab ? "active" : "inactive"}
									className={`collapsible-panel__tab ${collapsed && iconOnlyWhenCollapsed ? "collapsible-panel__tab--icon-only" : ""}`}
									tabIndex={tab.id === safeActiveTab ? 0 : -1}
									aria-label={tooltip}
									onClick={() => selectTab(tab.id)}
								>
									{tab.icon}
									{(!collapsed || !iconOnlyWhenCollapsed) && (
										<Text size="1" className="collapsible-panel__tab-label">{label}</Text>
									)}
									{tab.badge}
									{tab.hint && <span className="collapsible-panel__tab-hint" />}
								</button>
							</Tooltip>
						);
					})}
				</div>
			) : (
				summaryLabel
			)}

			{headerExtra && <div className="collapsible-panel__extra">{headerExtra}</div>}
		</Flex>
	);

	const content = (
		<Box className={`collapsible-panel__content collapsible-panel__content--${direction}`}>
			{enabledTabs.map((tab) => {
				if (tab.id !== safeActiveTab && !visitedTabsRef.current.has(tab.id)) return null;
				return (
					<div
						key={tab.id}
						className="collapsible-panel__tab-pane"
						hidden={tab.id !== safeActiveTab}
					>
						{tab.component}
					</div>
				);
			})}
		</Box>
	);

	return (
		<Box
			className={`collapsible-panel collapsible-panel--${direction} ${collapsed ? "collapsible-panel--collapsed" : ""
				} ${isTopPanel ? "collapsible-panel--top" : ""} ${className}`}
		>
			{header}
			{!collapsed && content}
		</Box>
	);
};

export default CollapsiblePanel;
