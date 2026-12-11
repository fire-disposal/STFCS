/**
 * ViewControlSidebarPanel - 视图控制面板（固定右栏，单列全高）
 *
 * 布局：
 * - 摄像机：常用操作（缩放 / 旋转 / 重置 / 坐标跳转）在首屏，坐标跳转折在详情里
 * - 游标：坐标输入一行
 * - 图层显示：吃掉剩余高度，长列表独立滚动，底栏常驻“全部显示 / 全部隐藏”
 */

import React, { useCallback, useState } from "react";
import {
	ZoomIn,
	ZoomOut,
	RotateCcw,
	RotateCw,
	Home,
	Target,
	Camera,
	Layers,
	ChevronDown,
	ChevronRight,
	Eye,
	EyeOff,
} from "lucide-react";
import { Button, Flex, Text, IconButton, Tooltip, Checkbox } from "@radix-ui/themes";
import { useUIStore } from "@/state/stores/uiStore";
import { CoordinateInput } from "@/ui/shared/CoordinateInput";
import { CursorInput } from "@/ui/shared/CursorInput";
import { useCameraAnimation } from "@/renderer/systems/useCameraAnimation";
import "./fixed-sidebar-panels.css";

interface LayerItem {
	key: string;
	label: string;
}

const ALL_LAYER_ITEMS: LayerItem[] = [
	{ key: "textures", label: "贴图图层" },
	{ key: "weaponLayer", label: "战术视图" },
	{ key: "weaponArcs", label: "攻击范围" },
	{ key: "shieldArc", label: "护盾弧" },
	{ key: "movementRange", label: "移动范围" },
	{ key: "hexagonArmor", label: "护甲" },
	{ key: "labels", label: "标签" },
	{ key: "grid", label: "网格" },
	{ key: "background", label: "星空" },
];

export const ViewControlSidebarPanel: React.FC = () => {
	const {
		zoom,
		cameraPosition,
		viewRotation,
		toggles,
		setZoom,
		setCameraPosition,
		setViewRotation,
		toggle,
		mapCursor,
		setMapCursor,
	} = useUIStore();

	const [coordsOpen, setCoordsOpen] = useState(false);

	const cameraAnimation = useCameraAnimation({
		onCameraChange: setCameraPosition,
		onViewRotationChange: setViewRotation,
		onZoomChange: setZoom,
		currentX: cameraPosition.x,
		currentY: cameraPosition.y,
		currentRotation: viewRotation,
		currentZoom: zoom,
	});

	const handleZoomIn = useCallback(() => setZoom(Math.min(zoom * 1.2, 5)), [zoom, setZoom]);
	const handleZoomOut = useCallback(() => setZoom(Math.max(zoom / 1.2, 0.5)), [zoom, setZoom]);
	const handleRotateLeft = useCallback(() => setViewRotation((viewRotation - 15 + 360) % 360), [viewRotation, setViewRotation]);
	const handleRotateRight = useCallback(() => setViewRotation((viewRotation + 15) % 360), [viewRotation, setViewRotation]);
	const handleResetAll = useCallback(() => {
		setCameraPosition(0, 0);
		setViewRotation(0);
		setZoom(1);
	}, [setCameraPosition, setViewRotation, setZoom]);
	const handleShowAllLayers = useCallback(() => {
		for (const layer of ALL_LAYER_ITEMS) {
			if (!toggles[layer.key as keyof typeof toggles]) toggle(layer.key);
		}
	}, [toggles, toggle]);
	const handleHideAllLayers = useCallback(() => {
		for (const layer of ALL_LAYER_ITEMS) {
			if (toggles[layer.key as keyof typeof toggles]) toggle(layer.key);
		}
	}, [toggles, toggle]);

	const cursorX = mapCursor?.x ?? 0;
	const cursorY = mapCursor?.y ?? 0;
	const cursorR = mapCursor?.r ?? 0;

	const activeLayerCount = ALL_LAYER_ITEMS.reduce(
		(sum, layer) => (toggles[layer.key as keyof typeof toggles] ? sum + 1 : sum),
		0,
	);

	return (
		<div className="fsb-panel">
			<div className="fsb-sections">
				{/* 摄像机 */}
				<section className="fsb-section">
					<div className="fsb-section__head">
						<Camera size={11} />
						摄像机
						<span className="fsb-section__head-spacer" />
						<span className="fsb-num">{Math.round(cameraPosition.x)}, {Math.round(cameraPosition.y)}</span>
					</div>
					<div className="fsb-section__body">
						<div className="fsb-row">
							<Tooltip content="缩小">
								<IconButton size="1" variant="soft" onClick={handleZoomOut} aria-label="缩小">
									<ZoomOut size={12} />
								</IconButton>
							</Tooltip>
							<Text size="1" weight="bold" className="fsb-num" style={{ minWidth: 36, textAlign: "center" }}>
								{(zoom * 100).toFixed(0)}%
							</Text>
							<Tooltip content="放大">
								<IconButton size="1" variant="soft" onClick={handleZoomIn} aria-label="放大">
									<ZoomIn size={12} />
								</IconButton>
							</Tooltip>
							<div className="fsb-title-row__spacer" />
							<Tooltip content="左旋 15°">
								<IconButton size="1" variant="soft" onClick={handleRotateLeft} aria-label="左旋">
									<RotateCcw size={12} />
								</IconButton>
							</Tooltip>
							<Text size="1" weight="bold" className="fsb-num" style={{ minWidth: 30, textAlign: "center" }}>
								{Math.round(viewRotation)}°
							</Text>
							<Tooltip content="右旋 15°">
								<IconButton size="1" variant="soft" onClick={handleRotateRight} aria-label="右旋">
									<RotateCw size={12} />
								</IconButton>
							</Tooltip>
							<Tooltip content="重置视图">
								<IconButton size="1" variant="soft" onClick={handleResetAll} aria-label="重置视图">
									<Home size={12} />
								</IconButton>
							</Tooltip>
						</div>
						<Button
							size="1"
							variant="ghost"
							color="gray"
							onClick={() => setCoordsOpen((open) => !open)}
							aria-expanded={coordsOpen}
							style={{ alignSelf: "flex-start", padding: 0, height: 16 }}
						>
							{coordsOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
							坐标跳转
						</Button>
						{coordsOpen && (
							<CoordinateInput
								cameraX={cameraPosition.x}
								cameraY={cameraPosition.y}
								viewRotation={viewRotation}
								zoom={zoom}
								onCameraChange={setCameraPosition}
								onViewRotationChange={setViewRotation}
								onZoomChange={setZoom}
								animateToCoords={cameraAnimation.animateToCoords}
							/>
						)}
					</div>
				</section>

				{/* 游标 */}
				<section className="fsb-section">
					<div className="fsb-section__head">
						<Target size={11} />
						游标
						<span className="fsb-section__head-spacer" />
						<span className="fsb-num">{Math.round(cursorX)}, {Math.round(cursorY)}</span>
					</div>
					<div className="fsb-section__body">
						<CursorInput
							cursorX={cursorX}
							cursorY={cursorY}
							cursorR={cursorR}
							onCursorChange={setMapCursor}
						/>
					</div>
				</section>

				{/* 图层显示：两列勾选框，独立滚动 */}
				<section className="fsb-section fsb-section--fill">
					<div className="fsb-section__head">
						<Layers size={11} />
						图层显示
						<span className="fsb-section__head-spacer" />
						<span className="fsb-num">{activeLayerCount}/{ALL_LAYER_ITEMS.length}</span>
					</div>
					<div className="fsb-scroll" role="group" aria-label="图层显示">
						<div className="fsb-toggle-grid">
							{ALL_LAYER_ITEMS.map((layer) => {
								const active = Boolean(toggles[layer.key as keyof typeof toggles]);
								return (
									<label
										key={layer.key}
										className={`fsb-toggle ${active ? "fsb-toggle--on" : ""}`}
									>
										<Checkbox
											size="1"
											checked={active}
											onCheckedChange={() => toggle(layer.key)}
										/>
										<span className="fsb-toggle__label">{layer.label}</span>
									</label>
								);
							})}
						</div>
					</div>
				</section>
			</div>

			{/* 底栏：图层批量开关常驻 */}
			<div className="fsb-footer">
				<Button size="1" variant="soft" color="grass" onClick={handleShowAllLayers}>
					<Eye size={11} /> 全部显示
				</Button>
				<Button size="1" variant="soft" color="gray" onClick={handleHideAllLayers}>
					<EyeOff size={11} /> 全部隐藏
				</Button>
			</div>
		</div>
	);
};

export default ViewControlSidebarPanel;
