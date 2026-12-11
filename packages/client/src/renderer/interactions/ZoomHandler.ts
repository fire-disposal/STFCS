/**
 * 缩放交互 Hook
 *
 * 职责：
 * 1. 处理鼠标滚轮缩放
 * 2. 以鼠标位置为中心点缩放（世界坐标系保持稳定）
 * 3. 触发缩放动画（通过 useCamera.queueZoomToTarget）
 *
 * 缩放算法：
 * - wheel deltaY -> zoomFactor = exp(-deltaY * strength)
 * - 计算鼠标位置的世界坐标
 * - 计算缩放后的新世界坐标
 * - 调整相机位置使世界点保持稳定
 *
 * 与 useCamera 协作：
 * - clampZoom: 限制缩放范围 [0.5, 3.0]
 * - screenToWorldPoint: 屏幕坐标转世界坐标
 * - queueZoomToTarget: 触发缩放动画
 */

import { screenToWorld } from "@/utils/coordinateSystem";
import { useCallback } from "react";
import type { UseCameraResult } from "../systems/useCamera";
import type { CanvasSize } from "../core/useCanvasResize";

const UI_SCROLLABLE_SELECTORS = [
	"[data-radix-scroll-area-viewport]",
	".rt-ScrollAreaViewport",
	"[data-scroll-area]",
	".scroll-area",
	".right-sidebar",
	".combat-hud",
	".hangar-overlay",
	".top-bar",
	".collapsible-panel__content",
	".sidebar-edit-section",
	".weapon-col__content",
];

function isUIScrollable(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;

	for (const selector of UI_SCROLLABLE_SELECTORS) {
		if (target.closest(selector)) return true;
	}

	const element = target;
	const style = window.getComputedStyle(element);
	if (style.overflowY === "auto" || style.overflowY === "scroll" || style.overflow === "auto" || style.overflow === "scroll") {
		return true;
	}

	const parent = element.parentElement;
	if (parent) {
		const parentStyle = window.getComputedStyle(parent);
		if (parentStyle.overflowY === "auto" || parentStyle.overflowY === "scroll" || parentStyle.overflow === "auto" || parentStyle.overflow === "scroll") {
			return true;
		}
	}

	return false;
}

export interface UseZoomInteractionResult {
	queueZoom: (event: WheelEvent) => void;
}

export function useZoomInteraction(
	camera: UseCameraResult,
	canvasSize: CanvasSize
): UseZoomInteractionResult {
	const { clampZoom, screenToWorldPoint, cameraRef, queueZoomToTarget } = camera;

	const queueZoom = useCallback(
		(event: WheelEvent) => {
			if (isUIScrollable(event.target)) {
				return;
			}

			event.preventDefault();

			const hostRef = document.getElementById("game-canvas-host");
			const rect = hostRef?.getBoundingClientRect();
			if (!rect) return;

			const screenX = event.clientX - rect.left;
			const screenY = event.clientY - rect.top;
			const wheelStrength = event.deltaMode === 1 ? 0.09 : event.deltaMode === 2 ? 0.18 : 0.0016;
			const zoomFactor = Math.exp(-event.deltaY * wheelStrength);
			const current = cameraRef.current;
			const nextZoom = clampZoom(current.zoom * zoomFactor);
			const worldPoint = screenToWorldPoint(
				screenX,
				screenY,
				current.zoom,
				current.x,
				current.y,
				current.viewRotation ?? 0
			);

			const centerX = canvasSize.width / 2;
			const centerY = canvasSize.height / 2;
			const relativeX = screenX - centerX;
			const relativeY = screenY - centerY;
			const newWorldPoint = screenToWorld(
				relativeX,
				relativeY,
				nextZoom,
				0,
				0,
				current.viewRotation ?? 0
			);

			queueZoomToTarget({
				zoom: nextZoom,
				x: worldPoint.x - newWorldPoint.x,
				y: worldPoint.y - newWorldPoint.y,
			});
		},
		[clampZoom, screenToWorldPoint, canvasSize.width, canvasSize.height, cameraRef, queueZoomToTarget]
	);

	return { queueZoom };
}