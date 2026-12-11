/**
 * CollapsiblePanel - 侧栏纵向 Tab 容器
 *
 * 只服务右侧栏，收起态由 RightSidebar 自己画图标轨，这里只负责展开形态：
 * - 头部：图标 Tab（激活项显示名称）+ 附加控件；上下键切换，Home/End 跳到首尾
 * - 内容：只显示当前 Tab，面板已访问过就保持挂载但隐藏，切换不丢状态
 * - 内容区自身不滚动，滚动交给各面板；任何面板都不会被外层裁掉
 */

import React, { useCallback, useRef } from "react";
import { Text, Tooltip } from "@radix-ui/themes";
import "./collapsible-panel.css";

export interface TabConfig {
	id: string;
	label: string;
	icon?: React.ReactNode;
	component: React.ReactNode;
	enabled?: boolean;
}

export interface CollapsiblePanelProps {
	tabs: TabConfig[];
	/** 当前 Tab（已由调用方过滤为可用 Tab） */
	activeTab: string;
	onTabChange: (tabId: string) => void;
	/** 已访问过的 Tab，保持挂载以避免每次切换重建面板 */
	visitedTabs: Set<string>;
	/** Tab 与面板的 id 前缀，用于 aria-controls / aria-labelledby */
	idBase: string;
	/** 头部附加控件（如收起按钮） */
	headerExtra?: React.ReactNode;
}

export const CollapsiblePanel: React.FC<CollapsiblePanelProps> = ({
	tabs,
	activeTab,
	onTabChange,
	visitedTabs,
	idBase,
	headerExtra,
}) => {
	const tabsRef = useRef<HTMLDivElement>(null);

	const enabledTabs = tabs.filter((tab) => tab.enabled !== false);
	const index = enabledTabs.findIndex((tab) => tab.id === activeTab);
	const currentIndex = Math.max(index, 0);

	const focusTab = useCallback((tabId: string) => {
		const trigger = tabsRef.current?.querySelector<HTMLElement>(`[data-tab-id="${tabId}"]`);
		trigger?.focus();
		trigger?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, []);

	const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		let next: TabConfig | undefined;
		switch (event.key) {
			case "ArrowDown":
			case "ArrowRight":
				next = enabledTabs[(currentIndex + 1) % enabledTabs.length];
				break;
			case "ArrowUp":
			case "ArrowLeft":
				next = enabledTabs[(currentIndex - 1 + enabledTabs.length) % enabledTabs.length];
				break;
			case "Home":
				next = enabledTabs[0];
				break;
			case "End":
				next = enabledTabs[enabledTabs.length - 1];
				break;
			default:
				return;
		}
		if (!next) return;
		event.preventDefault();
		onTabChange(next.id);
		focusTab(next.id);
	}, [enabledTabs, currentIndex, onTabChange, focusTab]);

	const tabIdOf = (id: string) => `${idBase}-tab-${id}`;
	const panelIdOf = (id: string) => `${idBase}-panel-${id}`;

	return (
		<div className="collapsible-panel">
			<div className="collapsible-panel__header">
				<div
					ref={tabsRef}
					className="collapsible-panel__tabs"
					role="tablist"
					aria-orientation="horizontal"
					aria-label="侧栏面板"
					onKeyDown={handleKeyDown}
				>
					{enabledTabs.map((tab) => {
						const label = tab.label || "面板";
						const selected = tab.id === activeTab;
						return (
							<Tooltip key={tab.id} content={label}>
								<button
									type="button"
									role="tab"
									id={tabIdOf(tab.id)}
									data-tab-id={tab.id}
									data-state={selected ? "active" : "inactive"}
									aria-selected={selected}
									aria-controls={panelIdOf(tab.id)}
									tabIndex={selected ? 0 : -1}
									aria-label={label}
									className="collapsible-panel__tab"
									onClick={() => onTabChange(tab.id)}
								>
									{tab.icon}
									<Text size="1" as="span" className="collapsible-panel__tab-label">{label}</Text>
								</button>
							</Tooltip>
						);
					})}
				</div>
				{headerExtra && <div className="collapsible-panel__extra">{headerExtra}</div>}
			</div>

			<div className="collapsible-panel__content">
				{enabledTabs.map((tab) => {
					const selected = tab.id === activeTab;
					if (!selected && !visitedTabs.has(tab.id)) return null;
					return (
						<div
							key={tab.id}
							id={panelIdOf(tab.id)}
							role="tabpanel"
							aria-labelledby={tabIdOf(tab.id)}
							className="collapsible-panel__tab-pane"
							hidden={!selected}
						>
							{tab.component}
						</div>
					);
				})}
			</div>
		</div>
	);
};

export default CollapsiblePanel;
