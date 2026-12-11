/**
 * PixiCanvas - 战术地图主组件
 *
 * 职责：
 * 1. 组合所有渲染 hooks，构建完整渲染管线
 * 2. 直接订阅 uiStore，管理相机/选中舰船状态
 * 3. 封装交互逻辑（平移/旋转/缩放），不依赖父组件传递
 *
 * 渲染管线：
 * ├── useCanvasResize    - 容器尺寸监听
 * ├── useLayerSystem     - 层级系统初始化
 * ├── useCamera          - 相机动画控制
 * ├── useInteraction     - 拖拽交互状态
 * ├── useZoomInteraction - 缩放交互
 * ├── usePixiApp         - Pixi 应用 + 事件绑定
 * ├── useStarfield       - 星空背景生成
 * ├── useTextureLoader   - 贴图预加载
 * ├── useShipTextureRendering - 舰船贴图渲染
 * ├── useWeaponTextureRendering - 武器贴图渲染
 * └── useXxxRendering    - 各实体渲染
 *
 * Props 最小化原则：
 * - ships: 舰船数据列表
 * - onClick: 可选点击回调
 * - movementPreview: 移动预览状态
 * - 所有其他状态从 uiStore 内部订阅
 */

import { StarfieldGenerator } from "../systems/StarfieldBackground";
import { useUIStore } from "@/state/stores/uiStore";
import { useAllTokens, useGamePlayers, useGamePlayerId } from "@/state/stores/gameStore";
import { Application } from "@pixi/react";

import type { CombatToken } from "@vt/data";
import React, { useEffect, useRef, useCallback, useMemo, useSyncExternalStore } from "react";
import { useCamera } from "../systems/useCamera";
import { useCanvasResize } from "./useCanvasResize";
import { useCursorRendering } from "../systems/CursorRenderer";
import { useGridRendering } from "../systems/GridRenderer";
import { useInteraction } from "../interactions/InteractionHandler";
import { useLayerSystem } from "./useLayerSystem";
import { usePixiApp } from "./usePixiApp";
import { useShipRendering } from "../entities/ShipRenderer";
import { useShipHUDRendering } from "../entities/ShipHUDRenderer";
import { useStarfieldRendering } from "../systems/StarfieldRenderer";
import { useArmorHexagonRendering } from "../entities/ArmorHexagonRenderer";
import { useMovementVisualRendering } from "../entities/MovementVisualRenderer";
import { useWeaponArcRendering } from "../entities/WeaponArcRenderer";
import { useShieldArcRendering } from "../entities/ShieldArcRenderer";
import { useZoomInteraction } from "../interactions/ZoomHandler";
import { normalizeRotation, screenDeltaToWorldDelta } from "@/utils/coordinateSystem";
import { useTextureLoader } from "../systems/useTextureLoader";
import { useShipTextureRendering } from "../entities/ShipTextureRenderer";
import { useWeaponTextureRendering } from "../entities/WeaponTextureRenderer";
import { textureManager } from "../systems/TextureManager";
import {
	useDrawingRendering,
	useRemoteCursorRendering,
	usePingRendering,
	useNoteRendering,
	useViewportRendering,
} from "../overlays";

export interface OverlayHandlers {
	onDrawStream: (p: any) => void;
	onDrawCommit: (p: any) => void;
	onCursor: (p: any) => void;
	onPing: (p: any) => void;
	onPingRemove: (p: any) => void;
	onNote: (p: any) => void;
	onViewport: (p: any) => void;
	onClearDrawings: (p: any) => void;
	onClearNotes: (p: any) => void;
}

interface GameCanvasProps {
	onClick?: (x: number, y: number) => void;
	onOverlaySetup?: (handlers: OverlayHandlers) => void;
	overlayClientRef?: React.MutableRefObject<any>;
}

const useStarfield = () => {
	return useMemo(() => new StarfieldGenerator({
		deepStars: 1000,
		midStars: 300,
		nearStars: 80,
		range: 10000,
		parallaxStrength: 0.6,
		enableNebula: true,
		nebulaCount: 4,
		nebulaOpacity: 0.12,
	}), []);
};

function collectAssetIds(ships: CombatToken[]): string[] {
	const assetIds = new Set<string>();

	for (const ship of ships) {
		if (ship.spec.texture?.assetId) {
			assetIds.add(ship.spec.texture.assetId);
		}

		const mounts = ship.spec.mounts;
		if (mounts) {
			for (const mount of mounts) {
				const weapon = mount.weapon;
				if (weapon?.spec?.texture?.assetId) {
					assetIds.add(weapon.spec.texture.assetId);
				}
			}
		}
	}

	return Array.from(assetIds);
}

export const GameCanvas: React.FC<GameCanvasProps> = ({
	onClick,
	onOverlaySetup,
	overlayClientRef,
}) => {
	const ships = useAllTokens();
	const players = useGamePlayers();
	const playerId = useGamePlayerId();
	const hostRef = useRef<HTMLDivElement>(null);
	const canvasSize = useCanvasResize(hostRef);
	const starfield = useStarfield();

	const zoom = useUIStore((state) => state.zoom);
	const cameraPosition = useUIStore((state) => state.cameraPosition);
	const setCamera = useUIStore((state) => state.setCamera);
	const setZoom = useUIStore((state) => state.setZoom);
	const viewRotation = useUIStore((state) => state.viewRotation);
	const setViewRotation = useUIStore((state) => state.setViewRotation);
	const toggles = useUIStore((state) => state.toggles);
	const selectedShipId = useUIStore((state) => state.selectedShipId);
	const setMapCursor = useUIStore((state) => state.setMapCursor);
	const mapCursor = useUIStore((state) => state.mapCursor);
	const selectShip = useUIStore((state) => state.selectShip);
	const movementPreview = useUIStore((state) => state.movementPreview);
	const overlayMode = useUIStore((state) => state.overlayMode);
	const overlayColor = useUIStore((state) => state.overlayColor);

	const { grid: showGrid, background: showBackground, movementRange: showMovementRange, textures: showTextures, hpBars: showHpBars, fluxBars: showFluxBars, shipNames: showShipNames, ownerLabels: showOwnerLabels, weaponLayer: showWeaponLayer, starfieldParallax: animateStarfield } = toggles;

	const cameraPositionRef = useRef(cameraPosition);
	cameraPositionRef.current = cameraPosition;
	const viewRotationRef = useRef(viewRotation);
	viewRotationRef.current = viewRotation;
	const pendingCameraRef = useRef<{ x: number; y: number } | null>(null);
	const panFrameRef = useRef<number | null>(null);

	const flushPan = useCallback(() => {
		panFrameRef.current = null;
		const pending = pendingCameraRef.current;
		if (!pending) return;
		pendingCameraRef.current = null;
		setCamera(pending.x, pending.y, camera.cameraRef.current.zoom);
	}, [setCamera]);

	const handlePanDelta = useCallback((deltaX: number, deltaY: number) => {
		const worldDelta = screenDeltaToWorldDelta(deltaX, deltaY, camera.cameraRef.current.zoom, -viewRotationRef.current);
		const nextPosition = {
			x: cameraPositionRef.current.x - worldDelta.x,
			y: cameraPositionRef.current.y - worldDelta.y,
		};
		cameraPositionRef.current = nextPosition;
		pendingCameraRef.current = nextPosition;
		if (panFrameRef.current === null) {
			panFrameRef.current = requestAnimationFrame(flushPan);
		}
	}, [flushPan]);

	const handleRotateDelta = useCallback((delta: number) => {
		setViewRotation(normalizeRotation(viewRotationRef.current + delta));
	}, [setViewRotation]);

	useEffect(() => () => {
		if (panFrameRef.current !== null) cancelAnimationFrame(panFrameRef.current);
		panFrameRef.current = null;
		pendingCameraRef.current = null;
	}, []);

	const camera = useCamera(canvasSize, setCamera);
	const interaction = useInteraction(handlePanDelta, handleRotateDelta);
	const layerSystem = useLayerSystem();
	const zoomInteraction = useZoomInteraction(camera, canvasSize);

	const pixiApp = usePixiApp({
		canvasSize,
		cameraRef: camera.cameraRef,
		dragStateRef: interaction.dragStateRef,
		flushDragDelta: interaction.flushDragDelta,
		zoomInteraction,
		camera: { tickZoomAnimation: camera.tickZoomAnimation },
		onClick,
		setLayers: layerSystem.setLayers,
		setMapCursor,
		overlayMode,
		overlayColor,
		overlayClientRef: overlayClientRef,
		playerId: playerId ?? undefined,
		setZoom,
	});

	// 容器尺寸变化时显式重设 renderer（resizeTo 只覆盖部分布局变化）
	useEffect(() => {
		const app = pixiApp.pixiAppRef.current;
		if (!app?.renderer || canvasSize.width <= 0 || canvasSize.height <= 0) return;
		app.renderer.resize(canvasSize.width, canvasSize.height);
	}, [canvasSize.width, canvasSize.height, pixiApp.pixiAppRef]);

	const assetIds = useMemo(() => collectAssetIds(ships), [ships]);
	const textureCache = useTextureLoader(assetIds);

	const textureVersion = useSyncExternalStore(
		textureManager.subscribe.bind(textureManager),
		textureManager.getSnapshot.bind(textureManager),
	);
	const loadingProgress = useMemo(() => textureManager.getLoadingProgress(), [textureVersion]);
	const isLoadingTextures = loadingProgress.total > 0 && loadingProgress.loaded < loadingProgress.total;

	useCursorRendering(layerSystem.layers, mapCursor);
	useStarfieldRendering(layerSystem.layers, starfield, animateStarfield);

	useShipTextureRendering(layerSystem.layers, ships, textureCache);
	useWeaponTextureRendering(layerSystem.layers, ships, textureCache);

	useShipRendering(
		layerSystem.layers,
		ships,
		selectedShipId,
		{
			zoom,
			x: cameraPosition.x,
			y: cameraPosition.y,
			canvasWidth: canvasSize.width,
			canvasHeight: canvasSize.height,
			viewRotation,
		},
		{ onSelectShip: selectShip, storeSelectShip: selectShip },
		{ showWeaponLayer }
	);

	useShipHUDRendering(
		layerSystem.layers,
		ships,
		{ x: cameraPosition.x, y: cameraPosition.y, zoom, viewRotation },
		canvasSize,
		selectedShipId ?? null,
		{ showHpBars, showFluxBars, showShipNames, showOwnerLabels },
		players ?? {}
	);

	useArmorHexagonRendering(layerSystem.layers, ships);
	useShieldArcRendering(layerSystem.layers, ships);
	useMovementVisualRendering(layerSystem.layers, ships, selectedShipId ?? null, movementPreview ?? undefined, {
		show: showMovementRange,
	});
	useWeaponArcRendering(layerSystem.layers, ships, selectedShipId ?? null);
	useGridRendering(layerSystem.layers, showGrid);

	const drawingRenderer = useDrawingRendering(layerSystem.layers);
	const remoteCursor = useRemoteCursorRendering(layerSystem.layers);
	const pingRenderer = usePingRendering(layerSystem.layers);
	const noteRenderer = useNoteRendering(layerSystem.layers);
	const viewportRenderer = useViewportRendering(layerSystem.layers);

	const overlaySetupRef = useRef(onOverlaySetup);
	overlaySetupRef.current = onOverlaySetup;

	useEffect(() => {
		overlaySetupRef.current?.({
			onDrawStream: drawingRenderer.onDrawStream,
			onDrawCommit: drawingRenderer.onDrawCommit,
			onCursor: remoteCursor.onCursor,
			onPing: pingRenderer.onPing,
			onPingRemove: pingRenderer.onPingRemove,
			onNote: noteRenderer.onNote,
			onViewport: viewportRenderer.onViewport,
			onClearDrawings: drawingRenderer.onClear,
			onClearNotes: noteRenderer.onClear,
		});
	}, []);

	useEffect(() => {
		if (!layerSystem.layers) return;
		layerSystem.layers.tacticalTokens.visible = true;
		layerSystem.layers.shipSprites.visible = showTextures;
		layerSystem.layers.weaponSprites.visible = showTextures;
	}, [layerSystem.layers, showTextures]);

	const updateWorldTransformsRef = useRef(layerSystem.updateWorldTransforms);
	updateWorldTransformsRef.current = layerSystem.updateWorldTransforms;
	const updateHitAreasRef = useRef(layerSystem.updateHitAreas);
	updateHitAreasRef.current = layerSystem.updateHitAreas;

	useEffect(() => {
		camera.cameraRef.current = { x: cameraPosition.x, y: cameraPosition.y, zoom, viewRotation };
		updateWorldTransformsRef.current(
			zoom,
			cameraPosition.x,
			cameraPosition.y,
			canvasSize,
			viewRotation,
			showBackground
		);
	}, [camera, cameraPosition.x, cameraPosition.y, zoom, viewRotation, showBackground, canvasSize]);

	useEffect(() => {
		updateHitAreasRef.current(canvasSize);
	}, [canvasSize]);

	// 点击画布时取消输入框焦点（防止空格拖拽在输入框输入空格）
	useEffect(() => {
		const el = hostRef.current;
		if (!el) return;
		const handleMouseDown = () => {
			if (
				document.activeElement &&
				(document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "TEXTAREA")
			) {
				(document.activeElement as HTMLElement).blur();
			}
		};
		el.addEventListener("mousedown", handleMouseDown);
		return () => el.removeEventListener("mousedown", handleMouseDown);
	}, []);

	return (
		<div ref={hostRef} id="game-canvas-host" className="game-map-container" style={{ width: "100%", height: "100%" }}>
			<Application
				resizeTo={hostRef}
				resolution={window.devicePixelRatio || 1}
				autoDensity
				antialias
				background={0x06101a}
				eventMode="static"
				onInit={pixiApp.handleInit}
			/>
			{isLoadingTextures && (
				<div style={{
					position: "absolute",
					bottom: 8,
					left: 8,
					padding: "4px 8px",
					background: "rgba(0, 0, 0, 0.6)",
					color: "#6b8aaa",
					fontSize: 11,
					borderRadius: 4,
					pointerEvents: "none",
					zIndex: 100,
				}}>
					加载贴图 ({loadingProgress.loaded}/{loadingProgress.total})...
				</div>
			)}
		</div>
	);
};

export default GameCanvas;