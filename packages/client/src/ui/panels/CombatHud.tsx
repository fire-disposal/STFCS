/**
 * CombatHud - 画布上的本地面板层
 *
 * - 每个打开的舰船面板绑定自己的 shipId，不跟随全局选中舰船切换
 * - 面板是 DOM 覆盖层，不广播，其他玩家看不到
 * - 面板围绕舰船屏幕位置摆放，可拖动；位置是“面板中心 - 舰船中心”的屏幕偏移
 * - 同一舰船的多块面板默认纵向错开，彼此不重叠；不同舰船各自跟随
 * - 连线用 SVG 绘制，从舰船指向面板最近边；舰船被面板盖住时不画线
 * - 面板本身永远不旋转；图标轨层级高于面板并跟随选中舰船
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Tooltip } from "@radix-ui/themes";
import { Crosshair, GripVertical, Info, Move, Shield, X } from "lucide-react";
import type { CombatToken } from "@vt/data";
import { useUIStore } from "@/state/stores/uiStore";
import { useGameTokens } from "@/state/stores/gameStore";
import { worldToScreen } from "@/utils/coordinateSystem";
import ShipInfoPanel from "./ShipInfoPanel";
import MovementPanel from "./MovementPanel";
import WeaponPanel from "./WeaponPanel";
import ShieldPanel from "./ShieldPanel";
import "./battle-panel.css";
import "./combat-hud.css";

type PanelId = "ship-info" | "movement" | "weapon" | "shield";

interface PanelDef {
	id: PanelId;
	label: string;
	icon: React.ReactNode;
}

interface Point {
	x: number;
	y: number;
}

interface PanelLayout {
	key: string;
	shipId: string;
	panelId: PanelId;
	def: PanelDef;
	token: CombatToken;
	shipPoint: Point;
	center: Point;
	rect: { left: number; top: number; right: number; bottom: number };
	offset: Point;
	z: number;
}

const PANEL_DEFS: PanelDef[] = [
	{ id: "ship-info", label: "舰船信息", icon: <Info size={16} /> },
	{ id: "movement", label: "移动控制", icon: <Move size={16} /> },
	{ id: "weapon", label: "武器火控", icon: <Crosshair size={16} /> },
	{ id: "shield", label: "护盾管理", icon: <Shield size={16} /> },
];

const PANEL_ORDER: Record<PanelId, number> = { "ship-info": 0, movement: 1, weapon: 2, shield: 3 };

/** 画布内边距；面板距舰船的横向间距 */
const EDGE = 12;
const SHIP_GAP = 72;
const STACK_GAP = 10;
/** 画布放不下整组面板时，分组错开可用的最大纵向跨度 */
const FALLBACK_SPREAD = 260;

const RAIL_BTN = 36;
const RAIL_GAP = 3;
const RAIL_PAD = 5;
const RAIL_WIDTH = RAIL_BTN + RAIL_PAD * 2 + 2;
const RAIL_HEIGHT = PANEL_DEFS.length * RAIL_BTN + (PANEL_DEFS.length - 1) * RAIL_GAP + RAIL_PAD * 2 + 2;
/** 图标轨与舰船的间距，需大于面板的横向间隙 */
const RAIL_OFFSET = SHIP_GAP / 2;
/** 图标轨与相邻面板之间保留的留白 */
const RAIL_CLEARANCE = 4;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function panelKey(shipId: string, panelId: PanelId): string {
	return `${shipId}|${panelId}`;
}

function parsePanelKey(key: string): { shipId: string; panelId: PanelId } {
	const separator = key.indexOf("|");
	return { shipId: key.slice(0, separator), panelId: key.slice(separator + 1) as PanelId };
}

function shipDisplayName(token: CombatToken): string {
	return token.runtime?.displayName ?? token.metadata?.name ?? token.$id.slice(-6);
}

export const CombatHud: React.FC = () => {
	const hostRef = useRef<HTMLDivElement>(null);
	const railBtnRefs = useRef<Partial<Record<PanelId, HTMLButtonElement | null>>>({});
	const [size, setSize] = useState({ width: 0, height: 0 });

	const tokens = useGameTokens();
	const selectedShipId = useUIStore((state) => state.selectedShipId);
	const camera = useUIStore((state) => state.cameraPosition);
	const zoom = useUIStore((state) => state.zoom);
	const viewRotation = useUIStore((state) => state.viewRotation);
	const selectShip = useUIStore((state) => state.selectShip);

	const [panels, setPanels] = useState<Record<string, { z: number }>>({});
	const [offsets, setOffsets] = useState<Record<string, Point>>({});
	const [dragKey, setDragKey] = useState<string | null>(null);
	const zRef = useRef(10);
	const dragRef = useRef<{
		key: string;
		shipId: string;
		pointerId: number;
		startX: number;
		startY: number;
		baseX: number;
		baseY: number;
	} | null>(null);
	const pendingFocusRef = useRef<{ key: string; panelId: PanelId; shipId: string } | null>(null);

	useLayoutEffect(() => {
		const el = hostRef.current;
		if (!el) return;
		const measure = () => {
			const width = Math.floor(el.clientWidth);
			const height = Math.floor(el.clientHeight);
			setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
		};
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		measure();
		return () => observer.disconnect();
	}, []);

	const toScreen = useCallback((token: CombatToken): Point | null => {
		const position = token.runtime?.position;
		if (!position || !size.width || !size.height) return null;
		const screen = worldToScreen(position.x, position.y, zoom, camera.x, camera.y, viewRotation);
		return { x: size.width / 2 + screen.x, y: size.height / 2 + screen.y };
	}, [camera.x, camera.y, size.height, size.width, viewRotation, zoom]);

	// 面板尺寸随画布收敛：窄画布下优先保证不横向溢出
	const panelWidth = size.width > 0
		? Math.floor(clamp(size.width - EDGE * 2 - 24, Math.min(300, size.width - EDGE * 2 - 8), 560))
		: 560;
	const panelHeight = Math.round(clamp(size.height - RAIL_PAD * 2, 240, 340));
	const stacked = size.height > 0
		&& RAIL_HEIGHT + EDGE * 2 + 20 <= size.height
		&& panelHeight * 2 + STACK_GAP + EDGE * 2 <= size.height;

	// 允许面板出界，只保留至少一块可抓取的区域，避免全部被推回边角堆叠
	const MIN_VISIBLE_X = 140;
	const MIN_VISIBLE_Y = 38;
	const minCenterX = -panelWidth / 2 + MIN_VISIBLE_X;
	const maxCenterX = size.width + panelWidth / 2 - MIN_VISIBLE_X;
	const minCenterY = -panelHeight / 2 + MIN_VISIBLE_Y;
	const maxCenterY = size.height + panelHeight / 2 - MIN_VISIBLE_Y;
	const fallbackSpread = Math.max(120, Math.min(260, size.height * 0.35));

	/** 单块面板的默认偏移：按左右剩余空间选边，纵向居中 */
	const defaultOffsetFor = useCallback((shipPoint: Point, panelId: PanelId): Point => {
		const fitsRight = shipPoint.x + SHIP_GAP + panelWidth <= size.width - EDGE;
		const fitsLeft = shipPoint.x - SHIP_GAP - panelWidth >= EDGE;
		const side = fitsRight ? 1 : fitsLeft || shipPoint.x <= size.width / 2 ? -1 : 1;
		const centered = panelId === "weapon" ? 0 : (fallbackSpread / 6) * (PANEL_ORDER[panelId] - 1.5);
		return { x: side * (panelWidth / 2 + SHIP_GAP), y: Math.round(centered) };
	}, [fallbackSpread, panelWidth, size.width]);

	// 未拖动的面板：同一舰船的多块面板纵向错开；已拖动的面板按拖动结果处理
	const autoCenters = useMemo(() => {
		const centers = new Map<string, Point>();
		const byShip = new Map<string, { key: string; def: PanelDef; shipPoint: Point }[]>();
		for (const key of Object.keys(panels)) {
			if (offsets[key]) continue;
			const { shipId, panelId } = parsePanelKey(key);
			const token = tokens[shipId];
			const shipPoint = token ? toScreen(token) : null;
			const def = PANEL_DEFS.find((item) => item.id === panelId);
			if (!shipPoint || !def) continue;
			const list = byShip.get(shipId) ?? [];
			list.push({ key, def, shipPoint });
			byShip.set(shipId, list);
		}
		for (const list of byShip.values()) {
			if (list.length === 1) {
				const item = list[0];
				const offset = defaultOffsetFor(item.shipPoint, item.def.id);
				centers.set(item.key, { x: item.shipPoint.x + offset.x, y: item.shipPoint.y + offset.y });
				continue;
			}
			list.sort((a, b) => PANEL_ORDER[a.def.id] - PANEL_ORDER[b.def.id]);
			const count = list.length;
			// 以本组舰船纵坐标的中位数为中心展开，避免远端舰船把整组推偏
			const sorted = list.map((item) => item.shipPoint.y).sort((a, b) => a - b);
			const base = sorted[Math.floor((count - 1) / 2)];
			if (stacked) {
				const stride = panelHeight + STACK_GAP;
				const top = base - ((count - 1) * stride) / 2;
				list.forEach((item, index) => {
					const offset = defaultOffsetFor(item.shipPoint, item.def.id);
					centers.set(item.key, { x: item.shipPoint.x + offset.x, y: top + index * stride });
				});
			} else {
				const step = fallbackSpread / Math.max(1, count - 1);
				list.forEach((item, index) => {
					const offset = defaultOffsetFor(item.shipPoint, item.def.id);
					centers.set(item.key, {
						x: item.shipPoint.x + offset.x,
						y: base + (index - (count - 1) / 2) * step,
					});
				});
			}
		}
		return centers;
	}, [defaultOffsetFor, fallbackSpread, offsets, panelHeight, panels, stacked, toScreen, tokens]);

	const layouts = useMemo(() => {
		const result: PanelLayout[] = [];
		for (const [key, meta] of Object.entries(panels)) {
			const { shipId, panelId } = parsePanelKey(key);
			if (shipId !== selectedShipId) continue;
			const token = tokens[shipId];
			const def = PANEL_DEFS.find((item) => item.id === panelId);
			if (!token || !def) continue;
			const shipPoint = toScreen(token);
			if (!shipPoint) continue;
			const offset = offsets[key] ?? defaultOffsetFor(shipPoint, panelId);
			const raw = autoCenters.get(key) ?? { x: shipPoint.x + offset.x, y: shipPoint.y + offset.y };
			const center = {
				x: clamp(raw.x, minCenterX, maxCenterX),
				y: clamp(raw.y, minCenterY, maxCenterY),
			};
			result.push({
				key,
				shipId,
				panelId,
				def,
				token,
				shipPoint,
				center,
				rect: {
					left: center.x - panelWidth / 2,
					top: center.y - panelHeight / 2,
					right: center.x + panelWidth / 2,
					bottom: center.y + panelHeight / 2,
				},
				offset,
				z: meta.z,
			});
		}
		return result;
	}, [autoCenters, defaultOffsetFor, offsets, panelHeight, panelWidth, panels, selectedShipId, toScreen, tokens]);

	// 面板关闭后焦点若落回 body，交还给对应图标按钮
	useEffect(() => {
		const pending = pendingFocusRef.current;
		if (!pending || panels[pending.key]) return;
		pendingFocusRef.current = null;
		const active = document.activeElement;
		if (active && active !== document.body && !(active instanceof HTMLButtonElement && active.hasAttribute("aria-pressed"))) return;
		if (selectedShipId === pending.shipId) railBtnRefs.current[pending.panelId]?.focus();
	}, [layouts, panels, selectedShipId]);

	const closePanel = useCallback((key: string, panelId: PanelId, shipId: string) => {
		pendingFocusRef.current = { key, panelId, shipId };
		setPanels((prev) => {
			if (!prev[key]) return prev;
			const next = { ...prev };
			delete next[key];
			return next;
		});
	}, []);

	const raise = useCallback((key: string) => {
		setPanels((prev) => {
			if (!prev[key]) return prev;
			zRef.current += 1;
			return { ...prev, [key]: { z: zRef.current } };
		});
	}, []);

	const togglePanel = useCallback((shipId: string, panelId: PanelId) => {
		selectShip(shipId);
		const key = panelKey(shipId, panelId);
		zRef.current += 1;
		const z = zRef.current;
		setPanels((prev) => {
			if (prev[key]) {
				const next = { ...prev };
				delete next[key];
				return next;
			}
			return { ...prev, [key]: { z } };
		});
	}, [selectShip]);

	const selectedPanelSet = useMemo(() => {
		const ids = new Set<PanelId>();
		if (!selectedShipId) return ids;
		const prefix = `${selectedShipId}|`;
		for (const key of Object.keys(panels)) {
			if (key.startsWith(prefix)) ids.add(parsePanelKey(key).panelId);
		}
		return ids;
	}, [panels, selectedShipId]);

	// 未选中舰船时图标轨回到左下并禁用，避免操作隐藏面板
	const railShipId = selectedShipId;
	const railToken = railShipId ? tokens[railShipId] : undefined;
	const railPoint = railToken ? toScreen(railToken) : null;

	const railCenter = (() => {
		if (!railPoint || !size.width || !size.height) {
			return { x: RAIL_WIDTH / 2 + EDGE, y: Math.max(RAIL_HEIGHT / 2 + EDGE, size.height - RAIL_HEIGHT / 2 - EDGE) };
		}
		const dir = size.width - railPoint.x >= railPoint.x ? 1 : -1;
		let x = railPoint.x + dir * RAIL_OFFSET;
		if (dir > 0) {
			const clear = RAIL_WIDTH / 2 + RAIL_CLEARANCE;
			const blocking = layouts.filter((layout) => layout.shipId === railShipId && layout.rect.left < x + clear);
			if (blocking.length > 0) {
				const edge = Math.min(...blocking.map((layout) => layout.rect.left)) - clear;
				x = Math.max(x, edge);
			}
		}
		return {
			x: clamp(x, RAIL_WIDTH / 2 + 4, Math.max(RAIL_WIDTH / 2 + 4, size.width - RAIL_WIDTH / 2 - 4)),
			y: clamp(railPoint.y, RAIL_HEIGHT / 2 + 4, Math.max(RAIL_HEIGHT / 2 + 4, size.height - RAIL_HEIGHT / 2 - 4)),
		};
	})();

	const startDrag = useCallback((event: React.PointerEvent<HTMLDivElement>, layout: PanelLayout) => {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		selectShip(layout.shipId);
		raise(layout.key);
		dragRef.current = {
			key: layout.key,
			shipId: layout.shipId,
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			baseX: layout.center.x - layout.shipPoint.x,
			baseY: layout.center.y - layout.shipPoint.y,
		};
		setDragKey(layout.key);
		event.currentTarget.setPointerCapture(event.pointerId);
	}, [raise, selectShip]);

	const moveDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== event.pointerId) return;
		const token = tokens[drag.shipId];
		const shipPoint = token ? toScreen(token) : null;
		if (!shipPoint) return;
		const centerX = drag.baseX + shipPoint.x + event.clientX - drag.startX;
		const centerY = drag.baseY + shipPoint.y + event.clientY - drag.startY;
		const x = clamp(centerX, minCenterX, maxCenterX) - shipPoint.x;
		const y = clamp(centerY, minCenterY, maxCenterY) - shipPoint.y;
		setOffsets((prev) => {
			const current = prev[drag.key];
			if (current && Math.abs(current.x - x) < 0.5 && Math.abs(current.y - y) < 0.5) return prev;
			return { ...prev, [drag.key]: { x, y } };
		});
	}, [maxCenterX, maxCenterY, minCenterX, minCenterY, toScreen, tokens]);

	const endDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== event.pointerId) return;
		dragRef.current = null;
		setDragKey(null);
		const target = event.currentTarget;
		if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
	}, []);

	// 画布尺寸变化后把已存偏移收回新边界，保证面板仍可见、仍可拖动
	useEffect(() => {
		if (!size.width || !size.height) return;
		setOffsets((prev) => {
			let changed = false;
			const next: Record<string, Point> = {};
			for (const [key, offset] of Object.entries(prev)) {
				const token = tokens[parsePanelKey(key).shipId];
				const shipPoint = token ? toScreen(token) : null;
				if (!shipPoint) {
					next[key] = offset;
					continue;
				}
				const x = clamp(shipPoint.x + offset.x, minCenterX, maxCenterX) - shipPoint.x;
				const y = clamp(shipPoint.y + offset.y, minCenterY, maxCenterY) - shipPoint.y;
				if (Math.abs(x - offset.x) > 0.5 || Math.abs(y - offset.y) > 0.5) {
					changed = true;
					next[key] = { x, y };
				} else {
					next[key] = offset;
				}
			}
			return changed ? next : prev;
		});
	}, [maxCenterX, maxCenterY, minCenterX, minCenterY, size.height, size.width, toScreen, tokens]);

	const renderPanelBody = (layout: PanelLayout) => {
		switch (layout.panelId) {
			case "ship-info":
				return <ShipInfoPanel shipId={layout.shipId} />;
			case "movement":
				return <MovementPanel shipId={layout.shipId} canControl />;
			case "weapon":
				return <WeaponPanel shipId={layout.shipId} canControl />;
			case "shield":
				return <ShieldPanel shipId={layout.shipId} canControl />;
		}
	};

	const links = layouts.map((layout) => {
		const start = layout.shipPoint;
		// 舰船落在面板内，或（约 30px 半径的）舰船本体被其他面板盖住时不再连线
		const hidden = (start.x >= layout.rect.left && start.x <= layout.rect.right && start.y >= layout.rect.top && start.y <= layout.rect.bottom)
			|| layouts.some((other) => other.key !== layout.key
				&& start.x >= other.rect.left - 30 && start.x <= other.rect.right + 30
				&& start.y >= other.rect.top - 30 && start.y <= other.rect.bottom + 30);
		if (hidden) return null;
		const end = {
			x: clamp(start.x, layout.rect.left, layout.rect.right),
			y: clamp(start.y, layout.rect.top, layout.rect.bottom),
		};
		const dx = end.x - start.x;
		const dy = end.y - start.y;
		const path = Math.abs(dx) >= Math.abs(dy)
			? `M ${start.x} ${start.y} C ${start.x + dx * 0.5} ${start.y}, ${end.x - dx * 0.35} ${end.y}, ${end.x} ${end.y}`
			: `M ${start.x} ${start.y} C ${start.x} ${start.y + dy * 0.5}, ${end.x} ${end.y - dy * 0.35}, ${end.x} ${end.y}`;
		return (
			<g key={`link-${layout.key}`}>
				<path className="combat-hud__link-glow" d={path} />
				<path className="combat-hud__link" d={path} />
				<circle className="combat-hud__link-node" cx={start.x} cy={start.y} r={3.5} />
				<circle className="combat-hud__link-tip" cx={end.x} cy={end.y} r={2.5} />
			</g>
		);
	});

	return (
		<div ref={hostRef} className="combat-hud">
			<svg className="combat-hud__links" width={size.width} height={size.height} aria-hidden="true">
				{links}
			</svg>

			<div className="combat-hud__panel-layer">
				{layouts.map((layout) => (
					<div
						key={layout.key}
						className={`combat-hud__panel ${panelWidth + EDGE * 2 > size.width ? "combat-hud__panel--compact" : ""} ${dragKey === layout.key ? "combat-hud__panel--dragging" : ""}`}
						data-panel-id={layout.panelId}
						data-ship-id={layout.shipId}
						role="dialog"
						aria-label={`${shipDisplayName(layout.token)} ${layout.def.label}`}
						style={{
							left: layout.center.x,
							top: layout.center.y,
							width: panelWidth,
							height: panelHeight,
							zIndex: layout.z,
						}}
						onPointerDown={(event) => {
							event.stopPropagation();
							raise(layout.key);
							if (selectedShipId !== layout.shipId) selectShip(layout.shipId);
						}}
						onDoubleClick={(event) => event.stopPropagation()}
					>
						<div
							className="combat-hud__panel-head"
							onPointerDown={(event) => startDrag(event, layout)}
							onPointerMove={moveDrag}
							onPointerUp={endDrag}
							onPointerCancel={endDrag}
							onDoubleClick={(event) => {
								event.stopPropagation();
								setOffsets((prev) => {
									if (!prev[layout.key]) return prev;
									const next = { ...prev };
									delete next[layout.key];
									return next;
								});
							}}
						>
							<GripVertical size={13} className="combat-hud__grip" aria-hidden />
							<span className="combat-hud__panel-icon">{layout.def.icon}</span>
							<span className="combat-hud__panel-title">
								{shipDisplayName(layout.token)}，{layout.def.label}
							</span>
							<span className="combat-hud__panel-hint">拖动调整位置，双击复位</span>
							<button
								type="button"
								className="combat-hud__panel-close"
								aria-label={`关闭 ${layout.def.label}`}
								onPointerDown={(event) => event.stopPropagation()}
								onClick={(event) => {
									event.stopPropagation();
									closePanel(layout.key, layout.panelId, layout.shipId);
								}}
							>
								<X size={13} />
							</button>
						</div>
						<div className="combat-hud__panel-body">
							{renderPanelBody(layout)}
						</div>
					</div>
				))}
			</div>

			{/* 图标轨最后渲染，层级恒定高于面板层，面板不遮挡其点击 */}
			<div
				className={`combat-hud__rail ${selectedShipId ? "" : "combat-hud__rail--idle"}`}
				role="toolbar"
				aria-label="战斗面板"
				style={{ left: railCenter.x, top: railCenter.y }}
				onPointerDown={(event) => event.stopPropagation()}
				onDoubleClick={(event) => event.stopPropagation()}
			>
				{PANEL_DEFS.map((def) => {
					const active = selectedPanelSet.has(def.id);
					const disabled = !railShipId;
					return (
						<Tooltip key={def.id} content={disabled ? "先选择一艘舰船" : def.label}>
							<button
								ref={(el) => {
									railBtnRefs.current[def.id] = el;
								}}
								type="button"
								className={`combat-hud__rail-btn ${active ? "combat-hud__rail-btn--active" : ""}`}
								aria-label={def.label}
								aria-pressed={active}
								disabled={disabled}
								onClick={() => {
									if (railShipId) togglePanel(railShipId, def.id);
								}}
							>
								{def.icon}
							</button>
						</Tooltip>
					);
				})}
			</div>
		</div>
	);
};

export default CombatHud;
