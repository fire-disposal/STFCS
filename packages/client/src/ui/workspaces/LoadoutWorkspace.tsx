/**
 * 舰船 / 武器工坊：整页工作区。
 *
 * 三列布局（存档库 / 编辑区 / 预览），每列独立滚动，保存栏常驻。
 * 脏状态通过 onDirtyChange 上报，关闭确认由外层处理。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	Badge,
	Box,
	Button,
	Flex,
	Select,
	Tabs,
	Text,
	TextArea,
	TextField,
} from "@radix-ui/themes";
import {
	DamageType,
	HullSize,
	ShipClass,
	WeaponSlotSize,
	WeaponTagValues,
	isWeaponSizeCompatible,
	type InventoryToken,
	type WeaponJSON,
	type Texture,
	type WeaponTag,
} from "@vt/data";
import {
	AlertTriangle,
	Copy,
	ImageOff,
	Loader,
	Plus,
	Save,
	Search,
	ShieldCheck,
	Trash2,
	Upload,
} from "lucide-react";
import type { SocketNetworkManager } from "@/network";
import { notify } from "@/ui/shared/Notification";
import { useAssetSocket } from "@/hooks/useAssetSocket";
import { textureManager } from "@/renderer/systems/TextureManager";
import MiniShipPreview from "../shared/MiniShipPreview";
import MiniWeaponPreview from "../shared/MiniWeaponPreview";
import ColorKeyPickerPanel from "@/ui/shared/ColorKeyPickerPanel";
import { resizeImage, ASSET_LIMITS } from "@/utils/file";
import "./loadout-workspace.css";

export interface LoadoutWorkspaceProps {
	networkManager: SocketNetworkManager;
	onDirtyChange?: (dirty: boolean) => void;
}

interface CustomizeTokenListResponse {
	ships: InventoryToken[];
}

interface CustomizeWeaponListResponse {
	weapons: WeaponJSON[];
}

interface PresetListTokensResponse {
	presets: InventoryToken[];
}

interface PresetListWeaponsResponse {
	presets: WeaponJSON[];
}

type Kind = "ship" | "weapon";

const DAMAGE_SWATCH: Record<string, string> = {
	KINETIC: "#ffb347",
	ENERGY: "#4a9eff",
	HIGH_EXPLOSIVE: "#ff6f8f",
	FRAGMENTATION: "#f1c40f",
	EMP: "#9b59b6",
};

function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

function ensureShipDefaults(token: InventoryToken): InventoryToken {
	const next = clone(token);
	next.spec.mounts = next.spec.mounts ?? [];
	next.metadata = next.metadata ?? { name: next.$id };
	next.spec.texture = next.spec.texture ?? {};
	return next;
}

function ensureWeaponDefaults(weapon: WeaponJSON): WeaponJSON {
	const next = clone(weapon);
	next.metadata = next.metadata ?? { name: next.$id };
	next.spec.tags = next.spec.tags ?? [];
	return next;
}

function shortId(id: string): string {
	if (id.startsWith("preset:")) return id.slice(7);
	return id.length > 16 ? `${id.slice(0, 8)}...${id.slice(-4)}` : id;
}

function errText(error: unknown, fallback: string): string {
	if (error instanceof Error) return error.message;
	if (typeof error === "string" && error) return error;
	return fallback;
}

async function applyColorKeyToDataUrl(
	sourceDataUrl: string,
	applyKeyColor?: { color: string; tolerance: number },
): Promise<string> {
	if (!applyKeyColor || applyKeyColor.tolerance <= 0) return sourceDataUrl;

	const img = await new Promise<HTMLImageElement>((resolve, reject) => {
		const el = new Image();
		el.crossOrigin = "anonymous";
		el.onload = () => resolve(el);
		el.onerror = () => reject(new Error("图片解码失败"));
		el.src = sourceDataUrl;
	});

	const canvas = document.createElement("canvas");
	canvas.width = img.width;
	canvas.height = img.height;
	const ctx = canvas.getContext("2d");
	if (!ctx) return sourceDataUrl;

	ctx.drawImage(img, 0, 0);

	const imageData = ctx.getImageData(0, 0, img.width, img.height);
	const { data } = imageData;

	const hex = applyKeyColor.color.replace("#", "");
	const targetR = Number.parseInt(hex.slice(0, 2), 16);
	const targetG = Number.parseInt(hex.slice(2, 4), 16);
	const targetB = Number.parseInt(hex.slice(4, 6), 16);

	for (let i = 0; i < data.length; i += 4) {
		const dr = Math.abs(data[i] - targetR);
		const dg = Math.abs(data[i + 1] - targetG);
		const db = Math.abs(data[i + 2] - targetB);
		if (dr <= applyKeyColor.tolerance && dg <= applyKeyColor.tolerance && db <= applyKeyColor.tolerance) {
			data[i + 3] = 0;
		}
	}

	ctx.putImageData(imageData, 0, 0);
	return canvas.toDataURL("image/png");
}

/* === 小构件 === */

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
	<div className="lw__field">
		<Text size="1" className="lw__field-label">{label}</Text>
		{children}
	</div>
);

const Section: React.FC<{ title: string; sub?: string; actions?: React.ReactNode; children: React.ReactNode }> = ({
	title,
	sub,
	actions,
	children,
}) => (
	<section className="lw__section">
		<div className="lw__section-head">
			<div className="lw__section-title">
				<Text size="2" weight="bold">{title}</Text>
				{sub && <Text size="1" className="lw__section-sub">{sub}</Text>}
			</div>
			{actions && <div className="lw__section-actions">{actions}</div>}
		</div>
		{children}
	</section>
);

const StateBlock: React.FC<{
	icon: React.ReactNode;
	title: string;
	hint?: string;
	grow?: boolean;
	children?: React.ReactNode;
}> = ({ icon, title, hint, grow, children }) => (
	<div className={`lw__state${grow ? " lw__state--grow" : ""}`}>
		<span className="lw__state-icon">{icon}</span>
		<Text size="2">{title}</Text>
		{hint && <Text size="1" className="lw__muted-note">{hint}</Text>}
		{children}
	</div>
);

const ErrorLine: React.FC<{ message: string; onRetry?: () => void; inline?: boolean }> = ({
	message,
	onRetry,
	inline,
}) => (
	<div className={`lw__error${inline ? " lw__error--inline" : ""}`} role="alert">
		<AlertTriangle size={14} aria-hidden />
		<Text size="1" className="lw__error-text">{message}</Text>
		{onRetry && <Button size="1" variant="soft" color="red" onClick={onRetry}>重试</Button>}
	</div>
);

const SliderField: React.FC<{
	label: string;
	value: number;
	min: number;
	max: number;
	step?: number;
	onChange: (value: number) => void;
}> = ({ label, value, min, max, step, onChange }) => (
	<Field label={label}>
		<div className="lw__slider-row">
			<input
				className="customizer-range lw__slider"
				type="range"
				min={min}
				max={max}
				step={step}
				value={value}
				onChange={(e) => onChange(Number(e.target.value))}
				aria-label={label}
			/>
			<TextField.Root
				className="lw__number"
				type="number"
				step={step}
				value={String(value)}
				onChange={(e) => onChange(Number(e.target.value) || 0)}
				aria-label={`${label}数值`}
			/>
		</div>
	</Field>
);

interface PaintPatch {
	color: string;
	tolerance: number;
}

const PaintPanel: React.FC<{
	hasTexture: boolean;
	uploading: boolean;
	dragOver: boolean;
	paint: PaintPatch;
	onPaintColor: (color: string) => void;
	onPaintTolerance: (value: number) => void;
	offsetX: number;
	offsetY: number;
	scale: number;
	scaleMin: number;
	scaleMax: number;
	scaleStep: number;
	previewUrl: string | null;
	onOffsetX: (value: number) => void;
	onOffsetY: (value: number) => void;
	onScale: (value: number) => void;
	onPickFile: () => void;
	onRemoveTexture: () => void;
	inputRef: React.RefObject<HTMLInputElement | null>;
	onFile: (file: File) => void;
}> = ({
	hasTexture,
	uploading,
	dragOver,
	paint,
	onPaintColor,
	onPaintTolerance,
	offsetX,
	offsetY,
	scale,
	scaleMin,
	scaleMax,
	scaleStep,
	previewUrl,
	onOffsetX,
	onOffsetY,
	onScale,
	onPickFile,
	onRemoveTexture,
	inputRef,
	onFile,
}) => (
	<>
		<div className={`lw__dropzone${dragOver ? " lw__dropzone--over" : ""}`}>
			<div className="lw__dropzone-text">
				<Text size="1">{hasTexture ? "已设置贴图，可替换或删除" : "拖入 PNG/JPG/WebP 图片，或从本地选择"}</Text>
			</div>
			<Flex align="center" gap="2">
				{hasTexture && (
					<Button size="1" variant="soft" color="red" onClick={onRemoveTexture}>
						<Trash2 size={12} /> 删除贴图
					</Button>
				)}
				<Button size="1" variant="solid" color="blue" onClick={onPickFile} disabled={uploading}>
					{uploading ? (
						<><Loader size={12} className="radix-spin" /> 上传中</>
					) : (
						<><Upload size={12} /> 选择图片</>
					)}
				</Button>
			</Flex>
			<input
				ref={inputRef}
				className="lw__file-input"
				type="file"
				accept="image/png,image/jpeg,image/webp"
				tabIndex={-1}
				aria-hidden
				onChange={(e) => {
					const file = e.target.files?.[0];
					if (file) onFile(file);
					e.currentTarget.value = "";
				}}
			/>
		</div>

		<div className="lw__subhead">
			<Text size="1" weight="bold">位置与缩放</Text>
			<Text size="1" className="lw__muted-note">可在预览区直接拖动贴图</Text>
		</div>
		<div className="lw__grid lw__grid--3">
			<SliderField label="X 偏移（左舷为正）" value={offsetX} min={-100} max={100} onChange={onOffsetX} />
			<SliderField label="Y 偏移（船头为正）" value={offsetY} min={-100} max={100} onChange={onOffsetY} />
			<SliderField label="缩放比例" value={scale} min={scaleMin} max={scaleMax} step={scaleStep} onChange={onScale} />
		</div>

		<div className="lw__subhead">
			<Text size="1" weight="bold">透明化取色</Text>
		</div>
		<ColorKeyPickerPanel
			color={paint.color}
			tolerance={paint.tolerance}
			onColorChange={onPaintColor}
			onToleranceChange={onPaintTolerance}
			previewImageUrl={previewUrl}
		/>
	</>
);

/* === 主组件 === */

export const LoadoutWorkspace: React.FC<LoadoutWorkspaceProps> = ({ networkManager, onDirtyChange }) => {
	const socket = networkManager.getSocket();
	const assetSocket = useAssetSocket(socket);
	const shipTextureInputRef = useRef<HTMLInputElement | null>(null);
	const weaponTextureInputRef = useRef<HTMLInputElement | null>(null);

	const [activeTopTab, setActiveTopTab] = useState<Kind>("ship");
	const [shipEditorTab, setShipEditorTab] = useState<"form" | "json">("form");
	const [weaponEditorTab, setWeaponEditorTab] = useState<"form" | "json">("form");

	const [shipBuilds, setShipBuilds] = useState<InventoryToken[]>([]);
	const [weaponBuilds, setWeaponBuilds] = useState<WeaponJSON[]>([]);
	const [shipPresets, setShipPresets] = useState<InventoryToken[]>([]);
	const [weaponPresets, setWeaponPresets] = useState<WeaponJSON[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);

	const [selectedShipBuildId, setSelectedShipBuildId] = useState<string | null>(null);
	const [selectedWeaponBuildId, setSelectedWeaponBuildId] = useState<string | null>(null);
	const [shipDraft, setShipDraft] = useState<InventoryToken | null>(null);
	const [weaponDraft, setWeaponDraft] = useState<WeaponJSON | null>(null);
	const [shipRawJson, setShipRawJson] = useState("");
	const [weaponRawJson, setWeaponRawJson] = useState("");
	const [jsonError, setJsonError] = useState<{ kind: Kind; message: string } | null>(null);

	const [shipPreviewZoom, setShipPreviewZoom] = useState(2);
	const [weaponPreviewZoom, setWeaponPreviewZoom] = useState(2);
	const [texturePreviewUrl, setTexturePreviewUrl] = useState<string | null>(null);
	const [weaponTexturePreviewUrl, setWeaponTexturePreviewUrl] = useState<string | null>(null);

	const [keyColor, setKeyColor] = useState("#000000");
	const [keyTolerance, setKeyTolerance] = useState(0);
	const [weaponKeyColor, setWeaponKeyColor] = useState("#000000");
	const [weaponKeyTolerance, setWeaponKeyTolerance] = useState(0);
	const [shipColorKeyPreviewUrl, setShipColorKeyPreviewUrl] = useState<string | null>(null);
	const [weaponColorKeyPreviewUrl, setWeaponColorKeyPreviewUrl] = useState<string | null>(null);
	const [isUploadingShipTexture, setIsUploadingShipTexture] = useState(false);
	const [isUploadingWeaponTexture, setIsUploadingWeaponTexture] = useState(false);
	const [shipImageDimensions, setShipImageDimensions] = useState<{ w: number; h: number } | null>(null);
	const [weaponImageDimensions, setWeaponImageDimensions] = useState<{ w: number; h: number } | null>(null);
	const [shipDragOver, setShipDragOver] = useState(false);
	const [weaponDragOver, setWeaponDragOver] = useState(false);

	const [shipSearch, setShipSearch] = useState("");
	const [weaponSearch, setWeaponSearch] = useState("");
	const [shipFilter, setShipFilter] = useState("ALL");
	const [weaponFilter, setWeaponFilter] = useState("ALL");

	const [mountSelection, setMountSelection] = useState<string>("");
	const [pendingDelete, setPendingDelete] = useState<{ kind: Kind; id: string } | null>(null);
	const [pendingMountDelete, setPendingMountDelete] = useState<string | null>(null);
	const [busy, setBusy] = useState<{ kind: Kind; action: "save" | "create" | "copy" | "delete" } | null>(null);

	const shipBuildsRef = useRef<InventoryToken[]>([]);
	const weaponBuildsRef = useRef<WeaponJSON[]>([]);
	shipBuildsRef.current = shipBuilds;
	weaponBuildsRef.current = weaponBuilds;

	useEffect(() => {
		if (!socket) return;
		socket.on("response", assetSocket.handleResponse);
		return () => {
			socket.off("response", assetSocket.handleResponse);
		};
	}, [socket, assetSocket.handleResponse]);

	const send = useMemo(() => networkManager.request.bind(networkManager), [networkManager]);

	const reloadData = useCallback(async () => {
		setLoadError(null);
		try {
			const [shipListRes, weaponListRes, shipPresetRes, weaponPresetRes] = await Promise.all([
				send("customize:token", { action: "list" }) as Promise<CustomizeTokenListResponse>,
				send("customize:weapon", { action: "list" }) as Promise<CustomizeWeaponListResponse>,
				send("preset:list_tokens", {}) as Promise<PresetListTokensResponse>,
				send("preset:list_weapons", {}) as Promise<PresetListWeaponsResponse>,
			]);

			const ships = shipListRes.ships ?? [];
			const weapons = weaponListRes.weapons ?? [];
			setShipBuilds(ships);
			setWeaponBuilds(weapons);
			setShipPresets(shipPresetRes.presets ?? []);
			setWeaponPresets(weaponPresetRes.presets ?? []);
			setSelectedShipBuildId((prev) => (prev && ships.some((s) => s.$id === prev) ? prev : (ships[0]?.$id ?? null)));
			setSelectedWeaponBuildId((prev) => (prev && weapons.some((w) => w.$id === prev) ? prev : (weapons[0]?.$id ?? null)));
		} catch (error) {
			console.error("reloadData error:", error);
			setLoadError(errText(error, "加载失败"));
		} finally {
			setIsLoading(false);
		}
	}, [send]);

	useEffect(() => {
		void reloadData();
	}, [reloadData]);

	const loadTexturePreview = useCallback((assetId: string) => {
		setTexturePreviewUrl(textureManager.getTextureUrl(assetId));
	}, []);

	const loadWeaponTexturePreview = useCallback((assetId: string) => {
		setWeaponTexturePreviewUrl(textureManager.getTextureUrl(assetId));
	}, []);

	useEffect(() => {
		const selected = shipBuildsRef.current.find((item) => item.$id === selectedShipBuildId);
		if (!selected) {
			setShipDraft(null);
			setShipRawJson("");
			setTexturePreviewUrl(null);
			return;
		}
		const normalized = ensureShipDefaults(selected);
		setShipDraft(normalized);
		setShipRawJson(JSON.stringify(normalized, null, 2));
		setMountSelection(normalized.spec.mounts?.[0]?.id ?? "");
		if (normalized.spec.texture?.assetId) loadTexturePreview(normalized.spec.texture.assetId);
		else setTexturePreviewUrl(null);
	}, [selectedShipBuildId, loadTexturePreview]);

	useEffect(() => {
		const selected = weaponBuildsRef.current.find((item) => item.$id === selectedWeaponBuildId);
		if (!selected) {
			setWeaponDraft(null);
			setWeaponRawJson("");
			setWeaponTexturePreviewUrl(null);
			return;
		}
		const normalized = ensureWeaponDefaults(selected);
		setWeaponDraft(normalized);
		setWeaponRawJson(JSON.stringify(normalized, null, 2));
		if (normalized.spec.texture?.assetId) loadWeaponTexturePreview(normalized.spec.texture.assetId);
		else setWeaponTexturePreviewUrl(null);
	}, [selectedWeaponBuildId, loadWeaponTexturePreview]);

	const selectedMount = useMemo(() => {
		if (!shipDraft?.spec.mounts?.length || !mountSelection) return null;
		return shipDraft.spec.mounts.find((item) => item.id === mountSelection) ?? null;
	}, [shipDraft, mountSelection]);

	const isShipDirty = useMemo(() => {
		if (!shipDraft || !selectedShipBuildId) return false;
		const original = shipBuilds.find((item) => item.$id === selectedShipBuildId);
		if (!original) return false;
		return JSON.stringify(shipDraft) !== JSON.stringify(ensureShipDefaults(original));
	}, [shipDraft, selectedShipBuildId, shipBuilds]);

	const isWeaponDirty = useMemo(() => {
		if (!weaponDraft || !selectedWeaponBuildId) return false;
		const original = weaponBuilds.find((item) => item.$id === selectedWeaponBuildId);
		if (!original) return false;
		return JSON.stringify(weaponDraft) !== JSON.stringify(ensureWeaponDefaults(original));
	}, [weaponDraft, selectedWeaponBuildId, weaponBuilds]);

	const isDirty = isShipDirty || isWeaponDirty;

	const onDirtyChangeRef = useRef(onDirtyChange);
	onDirtyChangeRef.current = onDirtyChange;

	useEffect(() => {
		onDirtyChangeRef.current?.(isDirty);
	}, [isDirty]);

	useEffect(() => () => onDirtyChangeRef.current?.(false), []);

	/* === 选择与确认 === */

	const handleSelectShip = useCallback((id: string) => {
		if (id === selectedShipBuildId) return;
		if (isShipDirty && !window.confirm("当前修改未保存，是否放弃？")) return;
		setSelectedShipBuildId(id);
	}, [selectedShipBuildId, isShipDirty]);

	const handleSelectWeapon = useCallback((id: string) => {
		if (id === selectedWeaponBuildId) return;
		if (isWeaponDirty && !window.confirm("当前修改未保存，是否放弃？")) return;
		setSelectedWeaponBuildId(id);
	}, [selectedWeaponBuildId, isWeaponDirty]);

	const compatibleWeapons = useMemo(() => {
		if (!selectedMount) return [];
		return weaponBuilds.filter((item) => isWeaponSizeCompatible(selectedMount.size, item.spec.size));
	}, [selectedMount, weaponBuilds]);

	const shipGroups = useMemo(() => {
		const q = shipSearch.trim().toLowerCase();
		const map = new Map<string, InventoryToken[]>();
		for (const item of shipBuilds) {
			const name = (item.metadata?.name ?? item.$id).toLowerCase();
			const matchesSearch = !q || name.includes(q) || item.$id.toLowerCase().includes(q);
			const matchesFilter = shipFilter === "ALL" || item.spec.size === shipFilter;
			if (!matchesSearch || !matchesFilter) continue;
			const bucket = map.get(item.spec.size);
			if (bucket) bucket.push(item);
			else map.set(item.spec.size, [item]);
		}
		return [...map.entries()];
	}, [shipBuilds, shipSearch, shipFilter]);

	const weaponGroups = useMemo(() => {
		const q = weaponSearch.trim().toLowerCase();
		const map = new Map<string, WeaponJSON[]>();
		for (const item of weaponBuilds) {
			const name = (item.metadata?.name ?? item.$id).toLowerCase();
			const matchesSearch = !q || name.includes(q) || item.$id.toLowerCase().includes(q);
			const matchesFilter = weaponFilter === "ALL" || item.spec.size === weaponFilter;
			if (!matchesSearch || !matchesFilter) continue;
			const bucket = map.get(item.spec.size);
			if (bucket) bucket.push(item);
			else map.set(item.spec.size, [item]);
		}
		return [...map.entries()];
	}, [weaponBuilds, weaponSearch, weaponFilter]);

	/* === 草稿更新 === */

	const updateShipDraft = useCallback((updater: (draft: InventoryToken) => void) => {
		setShipDraft((prev) => {
			if (!prev) return prev;
			const next = clone(prev);
			updater(next);
			setShipRawJson(JSON.stringify(next, null, 2));
			return next;
		});
	}, []);

	const updateWeaponDraft = useCallback((updater: (draft: WeaponJSON) => void) => {
		setWeaponDraft((prev) => {
			if (!prev) return prev;
			const next = clone(prev);
			updater(next);
			setWeaponRawJson(JSON.stringify(next, null, 2));
			return next;
		});
	}, []);

	const updateShipTexture = useCallback((updates: Partial<Texture>) => {
		updateShipDraft((draft) => {
			draft.spec.texture = { ...draft.spec.texture, ...updates };
		});
	}, [updateShipDraft]);

	const updateWeaponTexture = useCallback((updates: Partial<Texture>) => {
		updateWeaponDraft((draft) => {
			draft.spec.texture = { ...draft.spec.texture, ...updates };
		});
	}, [updateWeaponDraft]);

	const updateMount = useCallback((mountId: string, updater: (mount: NonNullable<InventoryToken["spec"]["mounts"]>[number]) => void) => {
		updateShipDraft((draft) => {
			const mount = draft.spec.mounts?.find((m) => m.id === mountId);
			if (mount) updater(mount);
		});
	}, [updateShipDraft]);

	/* === RPC 动作 === */

	const createShipBuild = useCallback(async () => {
		const base = shipPresets[0] ?? shipBuilds[0];
		if (!base) {
			notify.error("暂无可用模板，无法新增舰船");
			return;
		}
		setBusy({ kind: "ship", action: "create" });
		try {
			const nextName = `新舰船 ${shipBuilds.length + 1}`;
			const token = ensureShipDefaults(clone(base));
			token.metadata = { ...(token.metadata ?? { name: nextName }), name: nextName };
			const res = await send("customize:token", { action: "upsert", token }) as { ship?: InventoryToken };
			notify.success("已新增舰船");
			await reloadData();
			if (res.ship?.$id) setSelectedShipBuildId(res.ship.$id);
		} catch (error) {
			notify.error(errText(error, "新增失败"));
		} finally {
			setBusy(null);
		}
	}, [send, reloadData, shipBuilds.length, shipPresets]);

	const createWeaponBuild = useCallback(async () => {
		const base = weaponPresets[0] ?? weaponBuilds[0];
		if (!base) {
			notify.error("暂无可用模板，无法新增武器");
			return;
		}
		setBusy({ kind: "weapon", action: "create" });
		try {
			const nextName = `新武器 ${weaponBuilds.length + 1}`;
			const weapon = ensureWeaponDefaults(clone(base));
			weapon.metadata = { ...(weapon.metadata ?? { name: nextName }), name: nextName };
			const res = await send("customize:weapon", { action: "upsert", weapon }) as { weapon?: WeaponJSON };
			notify.success("已新增武器");
			await reloadData();
			if (res.weapon?.$id) setSelectedWeaponBuildId(res.weapon.$id);
		} catch (error) {
			notify.error(errText(error, "新增失败"));
		} finally {
			setBusy(null);
		}
	}, [send, reloadData, weaponBuilds.length, weaponPresets]);

	const validateShipRaw = useCallback(() => {
		try {
			const parsed = JSON.parse(shipRawJson) as InventoryToken;
			if (!parsed.$id || !parsed.spec) {
				setJsonError({ kind: "ship", message: "舰船 JSON 缺少 $id 或 spec" });
				return;
			}
			const withDefaults = ensureShipDefaults(parsed);
			setShipDraft(withDefaults);
			setShipRawJson(JSON.stringify(withDefaults, null, 2));
			setJsonError(null);
			setMountSelection(withDefaults.spec.mounts?.[0]?.id ?? "");
			notify.success("校验通过");
		} catch (error) {
			setJsonError({ kind: "ship", message: errText(error, "JSON 解析失败") });
		}
	}, [shipRawJson]);

	const validateWeaponRaw = useCallback(() => {
		try {
			const parsed = JSON.parse(weaponRawJson) as WeaponJSON;
			if (!parsed.$id || !parsed.spec) {
				setJsonError({ kind: "weapon", message: "武器 JSON 缺少 $id 或 spec" });
				return;
			}
			const withDefaults = ensureWeaponDefaults(parsed);
			setWeaponDraft(withDefaults);
			setWeaponRawJson(JSON.stringify(withDefaults, null, 2));
			setJsonError(null);
			notify.success("校验通过");
		} catch (error) {
			setJsonError({ kind: "weapon", message: errText(error, "JSON 解析失败") });
		}
	}, [weaponRawJson]);

	const resetShipDraft = useCallback(() => {
		if (!selectedShipBuildId) return;
		const original = shipBuildsRef.current.find((item) => item.$id === selectedShipBuildId);
		if (!original) return;
		const normalized = ensureShipDefaults(original);
		setShipDraft(normalized);
		setShipRawJson(JSON.stringify(normalized, null, 2));
		setMountSelection(normalized.spec.mounts?.[0]?.id ?? "");
		setJsonError(null);
		if (normalized.spec.texture?.assetId) loadTexturePreview(normalized.spec.texture.assetId);
		else setTexturePreviewUrl(null);
	}, [selectedShipBuildId, loadTexturePreview]);

	const resetWeaponDraft = useCallback(() => {
		if (!selectedWeaponBuildId) return;
		const original = weaponBuildsRef.current.find((item) => item.$id === selectedWeaponBuildId);
		if (!original) return;
		const normalized = ensureWeaponDefaults(original);
		setWeaponDraft(normalized);
		setWeaponRawJson(JSON.stringify(normalized, null, 2));
		setJsonError(null);
		if (normalized.spec.texture?.assetId) loadWeaponTexturePreview(normalized.spec.texture.assetId);
		else setWeaponTexturePreviewUrl(null);
	}, [selectedWeaponBuildId, loadWeaponTexturePreview]);

	const resetActiveDraft = useCallback(() => {
		if (activeTopTab === "ship") resetShipDraft();
		else resetWeaponDraft();
	}, [activeTopTab, resetShipDraft, resetWeaponDraft]);

	const saveShip = useCallback(async () => {
		if (!shipDraft || !selectedShipBuildId || !isShipDirty) return;
		setBusy({ kind: "ship", action: "save" });
		try {
			await send("customize:token", { action: "upsert", tokenId: selectedShipBuildId, token: shipDraft });
			notify.success("已保存");
			await reloadData();
		} catch (error) {
			notify.error(errText(error, "保存失败"));
		} finally {
			setBusy(null);
		}
	}, [send, reloadData, selectedShipBuildId, shipDraft, isShipDirty]);

	const saveWeapon = useCallback(async () => {
		if (!weaponDraft || !selectedWeaponBuildId || !isWeaponDirty) return;
		setBusy({ kind: "weapon", action: "save" });
		try {
			await send("customize:weapon", { action: "upsert", weaponId: selectedWeaponBuildId, weapon: weaponDraft });
			notify.success("已保存");
			await reloadData();
		} catch (error) {
			notify.error(errText(error, "保存失败"));
		} finally {
			setBusy(null);
		}
	}, [send, reloadData, selectedWeaponBuildId, weaponDraft, isWeaponDirty]);

	const copyShipPreset = useCallback(async (presetId: string) => {
		setBusy({ kind: "ship", action: "copy" });
		try {
			const res = await send("customize:token", { action: "copy_preset", presetId }) as { ship?: InventoryToken };
			notify.success("已复制");
			await reloadData();
			if (res.ship?.$id) setSelectedShipBuildId(res.ship.$id);
		} catch (error) {
			notify.error(errText(error, "复制失败"));
		} finally {
			setBusy(null);
		}
	}, [send, reloadData]);

	const copyWeaponPreset = useCallback(async (presetId: string) => {
		setBusy({ kind: "weapon", action: "copy" });
		try {
			const res = await send("customize:weapon", { action: "copy_preset", presetId }) as { weapon?: WeaponJSON };
			notify.success("已复制");
			await reloadData();
			if (res.weapon?.$id) setSelectedWeaponBuildId(res.weapon.$id);
		} catch (error) {
			notify.error(errText(error, "复制失败"));
		} finally {
			setBusy(null);
		}
	}, [send, reloadData]);

	const deleteShip = useCallback(async (shipId: string) => {
		setBusy({ kind: "ship", action: "delete" });
		try {
			await send("customize:token", { action: "delete", tokenId: shipId });
			notify.success("已删除");
			setSelectedShipBuildId(null);
			await reloadData();
		} catch (error) {
			notify.error(errText(error, "删除失败"));
		} finally {
			setBusy(null);
		}
	}, [send, reloadData]);

	const deleteWeapon = useCallback(async (weaponId: string) => {
		setBusy({ kind: "weapon", action: "delete" });
		try {
			await send("customize:weapon", { action: "delete", weaponId });
			notify.success("已删除");
			setSelectedWeaponBuildId(null);
			await reloadData();
		} catch (error) {
			notify.error(errText(error, "删除失败"));
		} finally {
			setBusy(null);
		}
	}, [send, reloadData]);

	/* === 贴图 === */

	const handleShipTextureUpload = useCallback(async (file: File) => {
		setIsUploadingShipTexture(true);
		try {
			const oldAssetId = shipDraft?.spec.texture?.assetId;
			const limits = ASSET_LIMITS.ship_texture;
			const prepared = await resizeImage(file, limits.maxWidth, limits.maxHeight);
			const assetId = await assetSocket.upload("ship_texture", prepared);
			updateShipTexture({ assetId });
			loadTexturePreview(assetId);
			if (oldAssetId && oldAssetId !== assetId) assetSocket.deleteAsset(oldAssetId).catch(() => {});
		} catch (err) {
			console.error("Ship texture upload failed:", err);
			notify.error(errText(err, "上传失败"));
		} finally {
			setIsUploadingShipTexture(false);
		}
	}, [assetSocket, updateShipTexture, loadTexturePreview, shipDraft]);

	const handleWeaponTextureUpload = useCallback(async (file: File) => {
		setIsUploadingWeaponTexture(true);
		try {
			const oldAssetId = weaponDraft?.spec.texture?.assetId;
			const limits = ASSET_LIMITS.weapon_texture;
			const prepared = await resizeImage(file, limits.maxWidth, limits.maxHeight);
			const assetId = await assetSocket.upload("weapon_texture", prepared);
			updateWeaponTexture({ assetId });
			loadWeaponTexturePreview(assetId);
			if (oldAssetId && oldAssetId !== assetId) assetSocket.deleteAsset(oldAssetId).catch(() => {});
		} catch (err) {
			console.error("Weapon texture upload failed:", err);
			notify.error(errText(err, "上传失败"));
		} finally {
			setIsUploadingWeaponTexture(false);
		}
	}, [assetSocket, updateWeaponTexture, loadWeaponTexturePreview, weaponDraft]);

	const removeShipTexture = useCallback(() => {
		const oldId = shipDraft?.spec.texture?.assetId;
		updateShipTexture({ assetId: undefined });
		setTexturePreviewUrl(null);
		setShipColorKeyPreviewUrl(null);
		if (oldId) assetSocket.deleteAsset(oldId).catch(() => {});
		notify.success("已移除贴图");
	}, [assetSocket, updateShipTexture, shipDraft]);

	const removeWeaponTexture = useCallback(() => {
		const oldId = weaponDraft?.spec.texture?.assetId;
		updateWeaponTexture({ assetId: undefined });
		setWeaponTexturePreviewUrl(null);
		setWeaponColorKeyPreviewUrl(null);
		if (oldId) assetSocket.deleteAsset(oldId).catch(() => {});
		notify.success("已移除贴图");
	}, [assetSocket, updateWeaponTexture, weaponDraft]);

	const handleDragOver = useCallback((e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
	}, []);

	const handleShipDrop = useCallback((e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
		setShipDragOver(false);
		const file = e.dataTransfer.files[0];
		if (file && file.type.startsWith("image/")) void handleShipTextureUpload(file);
	}, [handleShipTextureUpload]);

	const handleWeaponDrop = useCallback((e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
		setWeaponDragOver(false);
		const file = e.dataTransfer.files[0];
		if (file && file.type.startsWith("image/")) void handleWeaponTextureUpload(file);
	}, [handleWeaponTextureUpload]);

	/* === 预览合成 === */

	useEffect(() => {
		let disposed = false;
		const run = async () => {
			if (!texturePreviewUrl) {
				setShipColorKeyPreviewUrl(null);
				return;
			}
			if (keyTolerance <= 0) {
				setShipColorKeyPreviewUrl(texturePreviewUrl);
				return;
			}
			try {
				const next = await applyColorKeyToDataUrl(texturePreviewUrl, { color: keyColor, tolerance: keyTolerance });
				if (!disposed) setShipColorKeyPreviewUrl(next);
			} catch {
				if (!disposed) setShipColorKeyPreviewUrl(texturePreviewUrl);
			}
		};
		void run();
		return () => { disposed = true; };
	}, [texturePreviewUrl, keyColor, keyTolerance]);

	useEffect(() => {
		let disposed = false;
		const run = async () => {
			if (!weaponTexturePreviewUrl) {
				setWeaponColorKeyPreviewUrl(null);
				return;
			}
			if (weaponKeyTolerance <= 0) {
				setWeaponColorKeyPreviewUrl(weaponTexturePreviewUrl);
				return;
			}
			try {
				const next = await applyColorKeyToDataUrl(weaponTexturePreviewUrl, { color: weaponKeyColor, tolerance: weaponKeyTolerance });
				if (!disposed) setWeaponColorKeyPreviewUrl(next);
			} catch {
				if (!disposed) setWeaponColorKeyPreviewUrl(weaponTexturePreviewUrl);
			}
		};
		void run();
		return () => { disposed = true; };
	}, [weaponTexturePreviewUrl, weaponKeyColor, weaponKeyTolerance]);

	useEffect(() => {
		if (!texturePreviewUrl) {
			setShipImageDimensions(null);
			return;
		}
		const img = new Image();
		img.crossOrigin = "anonymous";
		img.onload = () => setShipImageDimensions({ w: img.naturalWidth, h: img.naturalHeight });
		img.src = texturePreviewUrl;
	}, [texturePreviewUrl]);

	useEffect(() => {
		if (!weaponTexturePreviewUrl) {
			setWeaponImageDimensions(null);
			return;
		}
		const img = new Image();
		img.crossOrigin = "anonymous";
		img.onload = () => setWeaponImageDimensions({ w: img.naturalWidth, h: img.naturalHeight });
		img.src = weaponTexturePreviewUrl;
	}, [weaponTexturePreviewUrl]);

	const shipPixelSize = Math.max(shipDraft?.spec.width ?? 40, shipDraft?.spec.length ?? 60);
	const shipFitScale = shipImageDimensions ? shipPixelSize / Math.max(shipImageDimensions.w, shipImageDimensions.h) : 1;
	const shipScaleMin = Math.max(0.05, shipFitScale * 0.1);
	const shipScaleMax = Math.max(2, shipFitScale * 3);
	const shipScaleStep = shipScaleMax > 5 ? 0.5 : shipScaleMax > 2 ? 0.1 : 0.05;

	const weaponPixelSize = 20;
	const weaponFitScale = weaponImageDimensions ? weaponPixelSize / Math.max(weaponImageDimensions.w, weaponImageDimensions.h) : 1;
	const weaponScaleMin = Math.max(0.05, weaponFitScale * 0.1);
	const weaponScaleMax = Math.max(2, weaponFitScale * 3);
	const weaponScaleStep = weaponScaleMax > 5 ? 0.5 : weaponScaleMax > 2 ? 0.1 : 0.05;

	/* === 快捷键 === */

	useEffect(() => {
		const handler = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.key === "s") {
				e.preventDefault();
				if (activeTopTab === "ship") void saveShip();
				else void saveWeapon();
			}
		};
		window.addEventListener("keydown", handler);
		return () => window.removeEventListener("keydown", handler);
	}, [activeTopTab, saveShip, saveWeapon]);

	/* === 渲染辅助 === */

	const activeDirty = activeTopTab === "ship" ? isShipDirty : isWeaponDirty;
	const activeSaving = busy?.kind === activeTopTab && busy.action === "save";
	const activeName = activeTopTab === "ship"
		? (shipDraft?.metadata?.name ?? "未选择舰船")
		: (weaponDraft?.metadata?.name ?? "未选择武器");
	const busyAny = busy !== null;

	const requestDelete = useCallback((kind: Kind, id: string) => {
		setPendingDelete({ kind, id });
		setPendingMountDelete(null);
	}, []);

	const confirmDelete = useCallback(() => {
		if (!pendingDelete) return;
		const { kind, id } = pendingDelete;
		setPendingDelete(null);
		if (kind === "ship") void deleteShip(id);
		else void deleteWeapon(id);
	}, [pendingDelete, deleteShip, deleteWeapon]);

	const switchTab = useCallback((value: string) => {
		setActiveTopTab(value as Kind);
	}, []);

	const renderShipLibrary = () => {
		const total = shipBuilds.length;
		const shown = shipGroups.reduce((sum, [, list]) => sum + list.length, 0);
		return (
			<>
				<div className="lw__lib-head">
					<div className="lw__lib-head-row">
						<Text size="2" weight="bold">舰船存档</Text>
						<Button size="1" variant="soft" onClick={() => void createShipBuild()} disabled={busyAny}>
							<Plus size={12} /> 新增
						</Button>
					</div>
					<TextField.Root
						className="lw__search-field"
						size="1"
						placeholder="搜索舰船名称"
						value={shipSearch}
						onChange={(e) => setShipSearch(e.target.value)}
						aria-label="搜索舰船"
					>
						<TextField.Slot><Search size={12} /></TextField.Slot>
					</TextField.Root>
					<div className="lw__lib-head-row">
						<Select.Root value={shipFilter} onValueChange={setShipFilter} size="1">
							<Select.Trigger aria-label="按船体筛选" />
							<Select.Content>
								<Select.Item value="ALL">全部船体</Select.Item>
								{Object.values(HullSize).map((v) => <Select.Item key={v} value={v}>{v}</Select.Item>)}
							</Select.Content>
						</Select.Root>
						<Text size="1" className="lw__count">
							{shown === total ? `${total} 艘` : `${shown} / ${total} 艘`}
						</Text>
					</div>
				</div>
				<div className="lw__colbody">
					{isLoading && (
						<div className="lw__skeleton" aria-label="加载中">
							<div className="lw__skeleton-row" />
							<div className="lw__skeleton-row" />
							<div className="lw__skeleton-row" />
						</div>
					)}
					{!isLoading && total === 0 && (
						<StateBlock
							icon={<Plus size={20} />}
							title="还没有舰船存档"
							hint={shipPresets.length > 0 ? "从预设模板新建一艘" : "暂无可用的预设模板"}
						>
							<Button size="1" onClick={() => void createShipBuild()} disabled={busyAny || shipPresets.length === 0}>
								<Plus size={12} /> 新建舰船
							</Button>
						</StateBlock>
					)}
					{!isLoading && total > 0 && shown === 0 && (
						<StateBlock
							icon={<Search size={20} />}
							title="没有匹配的舰船"
							hint="换个关键词或放宽筛选"
						>
							<Button size="1" variant="soft" onClick={() => { setShipSearch(""); setShipFilter("ALL"); }}>清除筛选</Button>
						</StateBlock>
					)}
					<div className="lw__list">
						{shipGroups.map(([size, items]) => (
							<div key={size}>
								<Text size="1" className="lw__list-group-title">{size}<Badge size="1" variant="soft" color="gray">{items.length}</Badge></Text>
								{items.map((item) => {
									const selected = selectedShipBuildId === item.$id;
									const deleting = pendingDelete?.kind === "ship" && pendingDelete.id === item.$id;
									return (
										<div key={item.$id} style={{ marginBottom: 4 }}>
											<div className={`lw__item${selected ? " lw__item--selected" : ""}`}>
												<button
													type="button"
													className="lw__item-select"
													onClick={() => handleSelectShip(item.$id)}
													aria-current={selected ? "true" : undefined}
												>
													<span className="lw__item-thumb">
														<MiniShipPreview token={item} zoom={0.3} onZoomChange={() => {}} />
													</span>
													<span className="lw__item-info">
														<span className="lw__item-name">
															<Text size="2">{item.metadata?.name ?? shortId(item.$id)}</Text>
															{selected && isShipDirty && <span className="lw__dirty-dot" aria-label="未保存" />}
														</span>
														<Text size="1" color="gray" className="lw__item-meta">
															{item.spec.class}，{item.spec.maxHitPoints} 耐久
														</Text>
													</span>
												</button>
												<div className="lw__item-actions">
													<Button
														size="1"
														variant="ghost"
														color="red"
														aria-label={`删除 ${item.metadata?.name ?? shortId(item.$id)}`}
														onClick={() => requestDelete("ship", item.$id)}
													>
														<Trash2 size={12} />
													</Button>
												</div>
											</div>
											{deleting && (
												<div className="lw__confirm">
													<Text size="1" className="lw__confirm-text">删除 {item.metadata?.name ?? shortId(item.$id)}？</Text>
													<Flex gap="1">
														<Button size="1" variant="soft" color="gray" onClick={() => setPendingDelete(null)}>取消</Button>
														<Button size="1" color="red" onClick={confirmDelete} disabled={busyAny}>删除</Button>
													</Flex>
												</div>
											)}
										</div>
									);
								})}
							</div>
						))}
					</div>

					{shipPresets.length > 0 && (
						<>
							<Text size="1" className="lw__list-group-title">预设模板<Badge size="1" variant="soft" color="gray">{shipPresets.length}</Badge></Text>
							<div className="lw__list">
								{shipPresets.map((preset) => (
									<div key={preset.$id} className="lw__item lw__item--preset">
										<span className="lw__item-info">
											<Text size="2" className="lw__item-name">{preset.metadata?.name ?? shortId(preset.$id)}</Text>
											<Text size="1" color="gray" className="lw__item-meta">
												{preset.spec.size}/{preset.spec.class}，{preset.spec.mounts?.length ?? 0} 挂点
											</Text>
										</span>
										<Button
											size="1"
											variant="soft"
											aria-label={`复制预设 ${preset.metadata?.name ?? shortId(preset.$id)}`}
											disabled={busyAny}
											onClick={() => void copyShipPreset(preset.$id)}
										>
											<Copy size={12} /> 复制
										</Button>
									</div>
								))}
							</div>
						</>
					)}
				</div>
			</>
		);
	};

	const renderWeaponLibrary = () => {
		const total = weaponBuilds.length;
		const shown = weaponGroups.reduce((sum, [, list]) => sum + list.length, 0);
		return (
			<>
				<div className="lw__lib-head">
					<div className="lw__lib-head-row">
						<Text size="2" weight="bold">武器存档</Text>
						<Button size="1" variant="soft" onClick={() => void createWeaponBuild()} disabled={busyAny}>
							<Plus size={12} /> 新增
						</Button>
					</div>
					<TextField.Root
						className="lw__search-field"
						size="1"
						placeholder="搜索武器名称"
						value={weaponSearch}
						onChange={(e) => setWeaponSearch(e.target.value)}
						aria-label="搜索武器"
					>
						<TextField.Slot><Search size={12} /></TextField.Slot>
					</TextField.Root>
					<div className="lw__lib-head-row">
						<Select.Root value={weaponFilter} onValueChange={setWeaponFilter} size="1">
							<Select.Trigger aria-label="按槽位筛选" />
							<Select.Content>
								<Select.Item value="ALL">全部槽位</Select.Item>
								{Object.values(WeaponSlotSize).map((v) => <Select.Item key={v} value={v}>{v}</Select.Item>)}
							</Select.Content>
						</Select.Root>
						<Text size="1" className="lw__count">
							{shown === total ? `${total} 门` : `${shown} / ${total} 门`}
						</Text>
					</div>
				</div>
				<div className="lw__colbody">
					{isLoading && (
						<div className="lw__skeleton" aria-label="加载中">
							<div className="lw__skeleton-row" />
							<div className="lw__skeleton-row" />
							<div className="lw__skeleton-row" />
						</div>
					)}
					{!isLoading && total === 0 && (
						<StateBlock
							icon={<Plus size={20} />}
							title="还没有武器存档"
							hint={weaponPresets.length > 0 ? "从预设模板新建一门武器" : "暂无可用的预设模板"}
						>
							<Button size="1" onClick={() => void createWeaponBuild()} disabled={busyAny || weaponPresets.length === 0}>
								<Plus size={12} /> 新建武器
							</Button>
						</StateBlock>
					)}
					{!isLoading && total > 0 && shown === 0 && (
						<StateBlock icon={<Search size={20} />} title="没有匹配的武器" hint="换个关键词或放宽筛选">
							<Button size="1" variant="soft" onClick={() => { setWeaponSearch(""); setWeaponFilter("ALL"); }}>清除筛选</Button>
						</StateBlock>
					)}
					<div className="lw__list">
						{weaponGroups.map(([size, items]) => (
							<div key={size}>
								<Text size="1" className="lw__list-group-title">{size}<Badge size="1" variant="soft" color="gray">{items.length}</Badge></Text>
								{items.map((item) => {
									const selected = selectedWeaponBuildId === item.$id;
									const deleting = pendingDelete?.kind === "weapon" && pendingDelete.id === item.$id;
									return (
										<div key={item.$id} style={{ marginBottom: 4 }}>
											<div className={`lw__item${selected ? " lw__item--selected" : ""}`}>
												<button
													type="button"
													className="lw__item-select"
													onClick={() => handleSelectWeapon(item.$id)}
													aria-current={selected ? "true" : undefined}
												>
													<span className="lw__item-thumb">
														<span className="lw__item-swatch" style={{ background: DAMAGE_SWATCH[item.spec.damageType] ?? "#6b8aaa" }} />
													</span>
													<span className="lw__item-info">
														<span className="lw__item-name">
															<Text size="2">{item.metadata?.name ?? shortId(item.$id)}</Text>
															{selected && isWeaponDirty && <span className="lw__dirty-dot" aria-label="未保存" />}
														</span>
														<Text size="1" color="gray" className="lw__item-meta">
															{item.spec.damageType}，{item.spec.damage} 伤害
														</Text>
													</span>
												</button>
												<div className="lw__item-actions">
													<Button
														size="1"
														variant="ghost"
														color="red"
														aria-label={`删除 ${item.metadata?.name ?? shortId(item.$id)}`}
														onClick={() => requestDelete("weapon", item.$id)}
													>
														<Trash2 size={12} />
													</Button>
												</div>
											</div>
											{deleting && (
												<div className="lw__confirm">
													<Text size="1" className="lw__confirm-text">删除 {item.metadata?.name ?? shortId(item.$id)}？</Text>
													<Flex gap="1">
														<Button size="1" variant="soft" color="gray" onClick={() => setPendingDelete(null)}>取消</Button>
														<Button size="1" color="red" onClick={confirmDelete} disabled={busyAny}>删除</Button>
													</Flex>
												</div>
											)}
										</div>
									);
								})}
							</div>
						))}
					</div>

					{weaponPresets.length > 0 && (
						<>
							<Text size="1" className="lw__list-group-title">预设模板<Badge size="1" variant="soft" color="gray">{weaponPresets.length}</Badge></Text>
							<div className="lw__list">
								{weaponPresets.map((preset) => (
									<div key={preset.$id} className="lw__item lw__item--preset">
										<span className="lw__item-info">
											<Text size="2" className="lw__item-name">{preset.metadata?.name ?? shortId(preset.$id)}</Text>
											<Text size="1" color="gray" className="lw__item-meta">
												{preset.spec.size}/{preset.spec.damageType}，{preset.spec.damage} 伤害，{preset.spec.range} 射程
											</Text>
										</span>
										<Button
											size="1"
											variant="soft"
											aria-label={`复制预设 ${preset.metadata?.name ?? shortId(preset.$id)}`}
											disabled={busyAny}
											onClick={() => void copyWeaponPreset(preset.$id)}
										>
											<Copy size={12} /> 复制
										</Button>
									</div>
								))}
							</div>
						</>
					)}
				</div>
			</>
		);
	};

	const renderShipEditor = () => {
		if (!shipDraft) {
			return (
				<div className="lw__colbody">
					<StateBlock grow icon={<Plus size={22} />} title="选择或新建一艘舰船" hint="从左侧存档列表开始" />
				</div>
			);
		}
		const jsonErr = jsonError?.kind === "ship" ? jsonError.message : null;
		return (
			<>
				<div className="lw__edit-head">
					<div className="lw__edit-head-row">
						<Text size="2" weight="bold" className="lw__item-name">{shipDraft.metadata?.name ?? shortId(shipDraft.$id)}</Text>
						{isShipDirty ? <Badge size="1" color="orange">未保存</Badge> : <Badge size="1" color="gray" variant="soft">已同步</Badge>}
					</div>
					<Tabs.Root value={shipEditorTab} onValueChange={(v) => setShipEditorTab(v as "form" | "json")}>
						<Tabs.List>
							<Tabs.Trigger value="form">表单</Tabs.Trigger>
							<Tabs.Trigger value="json">JSON</Tabs.Trigger>
						</Tabs.List>
					</Tabs.Root>
				</div>
				<div className="lw__colbody">
					{shipEditorTab === "json" ? (
						<Section title="JSON 编辑" sub="校验通过后覆盖表单">
							<TextArea rows={22} value={shipRawJson} onChange={(e) => setShipRawJson(e.target.value)} aria-label="舰船 JSON" />
							{jsonErr && <ErrorLine message={jsonErr} inline />}
							<div className="lw__json-actions">
								<Button size="1" variant="soft" onClick={validateShipRaw}>校验</Button>
								<Button size="1" variant="ghost" onClick={() => void navigator.clipboard.writeText(shipRawJson)}>
									<Copy size={12} /> 复制
								</Button>
								<Button size="1" variant="ghost" onClick={resetShipDraft}>复位</Button>
							</div>
						</Section>
					) : (
						<>
							<Section title="基础">
								<div className="lw__grid lw__grid--2">
									<Field label="名称">
										<TextField.Root
											value={shipDraft.metadata?.name ?? ""}
											onChange={(e) => updateShipDraft((d) => { d.metadata = { ...d.metadata!, name: e.target.value }; })}
										/>
									</Field>
									<Field label="描述">
										<TextField.Root
											value={shipDraft.metadata?.description ?? ""}
											onChange={(e) => updateShipDraft((d) => { d.metadata = { ...d.metadata!, description: e.target.value }; })}
										/>
									</Field>
								</div>
								<div className="lw__grid lw__grid--4">
									<Field label="船体大小">
										<Select.Root value={shipDraft.spec.size} onValueChange={(v) => updateShipDraft((d) => { d.spec.size = v as HullSize; })}>
											<Select.Trigger />
											<Select.Content>{Object.values(HullSize).map((v) => <Select.Item key={v} value={v}>{v}</Select.Item>)}</Select.Content>
										</Select.Root>
									</Field>
									<Field label="舰船类型">
										<Select.Root value={shipDraft.spec.class} onValueChange={(v) => updateShipDraft((d) => { d.spec.class = v as ShipClass; })}>
											<Select.Trigger />
											<Select.Content>{Object.values(ShipClass).map((v) => <Select.Item key={v} value={v}>{v}</Select.Item>)}</Select.Content>
										</Select.Root>
									</Field>
									<Field label="宽度（像素）">
										<TextField.Root type="number" value={String(shipDraft.spec.width ?? 40)} onChange={(e) => updateShipDraft((d) => { d.spec.width = Number(e.target.value) || 40; })} />
									</Field>
									<Field label="长度（像素）">
										<TextField.Root type="number" value={String(shipDraft.spec.length ?? 60)} onChange={(e) => updateShipDraft((d) => { d.spec.length = Number(e.target.value) || 60; })} />
									</Field>
								</div>
								<div className="lw__grid lw__grid--4">
									<Field label="船体耐久">
										<TextField.Root type="number" value={String(shipDraft.spec.maxHitPoints)} onChange={(e) => updateShipDraft((d) => { d.spec.maxHitPoints = Number(e.target.value) || 0; })} />
									</Field>
									<Field label="护甲/象限">
										<TextField.Root type="number" value={String(shipDraft.spec.armorMaxPerQuadrant ?? 0)} onChange={(e) => updateShipDraft((d) => { d.spec.armorMaxPerQuadrant = Number(e.target.value) || 0; })} />
									</Field>
									<Field label="辐能容量">
										<TextField.Root type="number" value={String(shipDraft.spec.fluxCapacity ?? 0)} onChange={(e) => updateShipDraft((d) => { d.spec.fluxCapacity = Number(e.target.value) || 0; })} />
									</Field>
									<Field label="辐能散耗">
										<TextField.Root type="number" value={String(shipDraft.spec.fluxDissipation ?? 0)} onChange={(e) => updateShipDraft((d) => { d.spec.fluxDissipation = Number(e.target.value) || 0; })} />
									</Field>
								</div>
								<div className="lw__grid lw__grid--3">
									<Field label="最大速度">
										<TextField.Root type="number" value={String(shipDraft.spec.maxSpeed ?? 0)} onChange={(e) => updateShipDraft((d) => { d.spec.maxSpeed = Number(e.target.value) || 0; })} />
									</Field>
									<Field label="转向速度">
										<TextField.Root type="number" value={String(shipDraft.spec.maxTurnRate ?? 0)} onChange={(e) => updateShipDraft((d) => { d.spec.maxTurnRate = Number(e.target.value) || 0; })} />
									</Field>
									<Field label="射程系数">
										<TextField.Root type="number" value={String(shipDraft.spec.rangeModifier ?? 1)} onChange={(e) => updateShipDraft((d) => { d.spec.rangeModifier = Number(e.target.value) || 1; })} />
									</Field>
								</div>
								<div className="lw__subhead">
									<Flex align="center" gap="2">
										<ShieldCheck size={14} />
										<Text size="1" weight="bold">护盾系统</Text>
										{shipDraft.spec.shield && <Badge size="1">{shipDraft.spec.shield.arc >= 360 ? "全向" : "定向"}</Badge>}
									</Flex>
									<Button size="1" variant="soft" onClick={() => updateShipDraft((d) => {
										d.spec.shield = d.spec.shield ? undefined : { arc: 360, radius: 50, efficiency: 1, upkeep: 0 };
									})}>
										{shipDraft.spec.shield ? "禁用护盾" : "启用护盾"}
									</Button>
								</div>
								{shipDraft.spec.shield && (
									<div className="lw__grid lw__grid--4">
										<Field label="覆盖角度">
											<TextField.Root type="number" value={String(shipDraft.spec.shield.arc)} onChange={(e) => updateShipDraft((d) => { if (d.spec.shield) d.spec.shield.arc = Number(e.target.value) || 0; })} />
										</Field>
										<Field label="护盾半径">
											<TextField.Root type="number" value={String(shipDraft.spec.shield.radius)} onChange={(e) => updateShipDraft((d) => { if (d.spec.shield) d.spec.shield.radius = Number(e.target.value) || 0; })} />
										</Field>
										<Field label="伤害效率">
											<TextField.Root type="number" value={String(shipDraft.spec.shield.efficiency ?? 1)} onChange={(e) => updateShipDraft((d) => { if (d.spec.shield) d.spec.shield.efficiency = Number(e.target.value) || 1; })} />
										</Field>
										<Field label="维持消耗">
											<TextField.Root type="number" value={String(shipDraft.spec.shield.upkeep ?? 0)} onChange={(e) => updateShipDraft((d) => { if (d.spec.shield) d.spec.shield.upkeep = Number(e.target.value) || 0; })} />
										</Field>
									</div>
								)}
							</Section>

							<Section
								title="武器挂载"
								sub={`${shipDraft.spec.mounts?.length ?? 0} 个挂点`}
								actions={
									<Button
										size="1"
										variant="soft"
										onClick={() => {
											const existingIds = shipDraft.spec.mounts?.map((m) => m.id) ?? [];
											let newId = "mount_1";
											let counter = 1;
											while (existingIds.includes(newId)) {
												counter++;
												newId = `mount_${counter}`;
											}
											updateShipDraft((draft) => {
												draft.spec.mounts = draft.spec.mounts ?? [];
												draft.spec.mounts.push({
													id: newId,
													size: WeaponSlotSize.SMALL,
													position: { x: 0, y: 0 },
													arc: 360,
												});
											});
											setMountSelection(newId);
											notify.success("已添加挂点");
										}}
									>
										<Plus size={12} /> 添加挂点
									</Button>
								}
							>
								<div className="lw__mounts">
									<div className="lw__mount-list">
										{shipDraft.spec.mounts?.length ? (
											shipDraft.spec.mounts.map((mount) => {
												const deletingMount = pendingMountDelete === mount.id;
												return (
													<div key={mount.id} style={{ marginBottom: 4 }}>
														<div className={`lw__item${mountSelection === mount.id ? " lw__item--selected" : ""}`}>
															<button
																type="button"
																className="lw__item-select"
																onClick={() => setMountSelection(mount.id)}
																aria-current={mountSelection === mount.id ? "true" : undefined}
															>
																<span className="lw__item-info">
																	<Text size="1" className="lw__item-name">{mount.displayName ?? mount.id}</Text>
																	<Text size="1" color="gray" className="lw__item-meta">
																		{mount.size}{mount.weapon ? `，${mount.weapon.metadata?.name ?? shortId(mount.weapon.$id)}` : ""}
																	</Text>
																</span>
															</button>
															<Button
																size="1"
																variant="ghost"
																color="red"
																aria-label={`删除挂点 ${mount.displayName ?? mount.id}`}
																onClick={() => setPendingMountDelete(deletingMount ? null : mount.id)}
															>
																<Trash2 size={12} />
															</Button>
														</div>
														{deletingMount && (
															<div className="lw__confirm">
																<Text size="1" className="lw__confirm-text">删除挂点？</Text>
																<Flex gap="1">
																	<Button size="1" variant="soft" color="gray" onClick={() => setPendingMountDelete(null)}>取消</Button>
																	<Button size="1" color="red" onClick={() => {
																		updateShipDraft((draft) => {
																			draft.spec.mounts = draft.spec.mounts?.filter((m) => m.id !== mount.id) ?? [];
																		});
																		if (mountSelection === mount.id) setMountSelection("");
																		setPendingMountDelete(null);
																		notify.success("已删除挂点");
																	}}>删除</Button>
																</Flex>
															</div>
														)}
													</div>
												);
											})
										) : (
											<Text size="1" className="lw__muted-note">暂无挂点</Text>
										)}
									</div>

									<div className="lw__mount-editor">
										{selectedMount ? (
											<>
												<div className="lw__grid lw__grid--2">
													<Field label="显示名称">
														<TextField.Root
															value={selectedMount.displayName ?? selectedMount.id}
															onChange={(e) => {
																const value = e.target.value;
																updateMount(selectedMount.id, (mount) => { mount.displayName = value; });
															}}
														/>
													</Field>
													<Field label="尺寸">
														<Select.Root
															value={selectedMount.size}
															onValueChange={(v) => {
																const size = v as WeaponSlotSize;
																const weapon = selectedMount.weapon;
																if (weapon && !isWeaponSizeCompatible(size, weapon.spec.size)) notify.error("尺寸不兼容，已卸载原武器");
																updateMount(selectedMount.id, (mount) => {
																	mount.size = size;
																	mount.weapon = undefined;
																});
															}}
														>
															<Select.Trigger />
															<Select.Content>
																{Object.values(WeaponSlotSize).map((v) => (
																	<Select.Item key={v} value={v}>{v}</Select.Item>
																))}
															</Select.Content>
														</Select.Root>
													</Field>
												</div>

												<div className="lw__grid lw__grid--2">
													<SliderField
														label="X 偏移（左舷为正）"
														value={selectedMount.position?.x ?? 0}
														min={-500}
														max={500}
														onChange={(value) => updateMount(selectedMount.id, (mount) => { mount.position = { ...(mount.position ?? { x: 0, y: 0 }), x: value }; })}
													/>
													<SliderField
														label="Y 偏移（船头为正）"
														value={selectedMount.position?.y ?? 0}
														min={-500}
														max={500}
														onChange={(value) => updateMount(selectedMount.id, (mount) => { mount.position = { ...(mount.position ?? { x: 0, y: 0 }), y: value }; })}
													/>
													<SliderField
														label="朝向角度"
														value={selectedMount.facing ?? 0}
														min={-180}
														max={180}
														onChange={(value) => updateMount(selectedMount.id, (mount) => { mount.facing = value; })}
													/>
													<SliderField
														label="射界角度"
														value={selectedMount.arc ?? 360}
														min={0}
														max={360}
														onChange={(value) => updateMount(selectedMount.id, (mount) => { mount.arc = value; })}
													/>
												</div>

												<Field label="武器挂载">
													<Flex align="center" gap="2">
														<Box style={{ flex: 1, minWidth: 0 }}>
															<Select.Root
																value={selectedMount.weapon?.$id ?? "__NONE__"}
																onValueChange={(v) => {
																	if (v === "__NONE__") {
																		updateMount(selectedMount.id, (mount) => { mount.weapon = undefined; });
																		return;
																	}
																	const matched = weaponBuilds.find((item) => item.$id === v);
																	if (!matched) return;
																	if (!isWeaponSizeCompatible(selectedMount.size, matched.spec.size)) {
																		notify.error("尺寸不兼容");
																		return;
																	}
																	updateMount(selectedMount.id, (mount) => { mount.weapon = matched; });
																	notify.success("已挂载");
																}}
															>
																<Select.Trigger placeholder={compatibleWeapons.length ? "选择武器" : "无兼容武器"} style={{ width: "100%" }} />
																<Select.Content>
																	<Select.Item value="__NONE__">不装载</Select.Item>
																	{compatibleWeapons.length === 0 && (
																		<Select.Item value="__EMPTY__" disabled>没有尺寸兼容的武器</Select.Item>
																	)}
																	{compatibleWeapons.map((item) => (
																		<Select.Item key={item.$id} value={item.$id}>
																			{item.metadata?.name ?? shortId(item.$id)}
																		</Select.Item>
																	))}
																</Select.Content>
															</Select.Root>
														</Box>
														{selectedMount.weapon && (
															<Button size="1" variant="ghost" color="red" onClick={() => updateMount(selectedMount.id, (mount) => { mount.weapon = undefined; })}>
																卸载
															</Button>
														)}
													</Flex>
												</Field>
											</>
										) : (
											<div className="lw__mount-empty">
												<Text size="2" className="lw__muted-note">在左侧选择挂点</Text>
											</div>
										)}
									</div>
								</div>
							</Section>

							<Section
								title="贴图"
								sub={shipDraft.spec.texture?.assetId ? "已设置" : "未设置"}
								actions={<Text size="1" className="lw__muted-note">{shipImageDimensions ? `${shipImageDimensions.w} x ${shipImageDimensions.h}` : "—"}</Text>}
							>
								<PaintPanel
									hasTexture={Boolean(shipDraft.spec.texture?.assetId)}
									uploading={isUploadingShipTexture}
									dragOver={shipDragOver}
									paint={{ color: keyColor, tolerance: keyTolerance }}
									onPaintColor={setKeyColor}
									onPaintTolerance={setKeyTolerance}
									offsetX={shipDraft.spec.texture?.offsetX ?? 0}
									offsetY={shipDraft.spec.texture?.offsetY ?? 0}
									scale={shipDraft.spec.texture?.scale ?? 1}
									scaleMin={shipScaleMin}
									scaleMax={shipScaleMax}
									scaleStep={shipScaleStep}
									previewUrl={texturePreviewUrl}
									onOffsetX={(value) => updateShipTexture({ offsetX: value })}
									onOffsetY={(value) => updateShipTexture({ offsetY: value })}
									onScale={(value) => updateShipTexture({ scale: value })}
									onPickFile={() => shipTextureInputRef.current?.click()}
									onRemoveTexture={removeShipTexture}
									inputRef={shipTextureInputRef}
									onFile={(file) => void handleShipTextureUpload(file)}
								/>
							</Section>
						</>
					)}
				</div>
			</>
		);
	};

	const renderWeaponEditor = () => {
		if (!weaponDraft) {
			return (
				<div className="lw__colbody">
					<StateBlock grow icon={<Plus size={22} />} title="选择或新建一门武器" hint="从左侧存档列表开始" />
				</div>
			);
		}
		const jsonErr = jsonError?.kind === "weapon" ? jsonError.message : null;
		const tags = weaponDraft.spec.tags ?? [];
		return (
			<>
				<div className="lw__edit-head">
					<div className="lw__edit-head-row">
						<Text size="2" weight="bold" className="lw__item-name">{weaponDraft.metadata?.name ?? shortId(weaponDraft.$id)}</Text>
						{isWeaponDirty ? <Badge size="1" color="orange">未保存</Badge> : <Badge size="1" color="gray" variant="soft">已同步</Badge>}
					</div>
					<Tabs.Root value={weaponEditorTab} onValueChange={(v) => setWeaponEditorTab(v as "form" | "json")}>
						<Tabs.List>
							<Tabs.Trigger value="form">表单</Tabs.Trigger>
							<Tabs.Trigger value="json">JSON</Tabs.Trigger>
						</Tabs.List>
					</Tabs.Root>
				</div>
				<div className="lw__colbody">
					{weaponEditorTab === "json" ? (
						<Section title="JSON 编辑" sub="校验通过后覆盖表单">
							<TextArea rows={22} value={weaponRawJson} onChange={(e) => setWeaponRawJson(e.target.value)} aria-label="武器 JSON" />
							{jsonErr && <ErrorLine message={jsonErr} inline />}
							<div className="lw__json-actions">
								<Button size="1" variant="soft" onClick={validateWeaponRaw}>校验</Button>
								<Button size="1" variant="ghost" onClick={() => void navigator.clipboard.writeText(weaponRawJson)}>
									<Copy size={12} /> 复制
								</Button>
								<Button size="1" variant="ghost" onClick={resetWeaponDraft}>复位</Button>
							</div>
						</Section>
					) : (
						<>
							<Section title="基础">
								<div className="lw__grid lw__grid--2">
									<Field label="名称">
										<TextField.Root
											value={weaponDraft.metadata?.name ?? ""}
											onChange={(e) => updateWeaponDraft((d) => { d.metadata = { ...(d.metadata ?? { name: d.$id }), name: e.target.value }; })}
										/>
									</Field>
									<Field label="描述">
										<TextField.Root
											value={weaponDraft.metadata?.description ?? ""}
											onChange={(e) => updateWeaponDraft((d) => { d.metadata = { ...(d.metadata ?? { name: d.$id }), description: e.target.value }; })}
										/>
									</Field>
								</div>
								<div className="lw__grid lw__grid--3">
									<Field label="槽位尺寸">
										<Select.Root value={weaponDraft.spec.size} onValueChange={(v) => updateWeaponDraft((d) => { d.spec.size = v as WeaponSlotSize; })}>
											<Select.Trigger />
											<Select.Content>{Object.values(WeaponSlotSize).map((v) => <Select.Item key={v} value={v}>{v}</Select.Item>)}</Select.Content>
										</Select.Root>
									</Field>
									<Field label="伤害类型">
										<Select.Root value={weaponDraft.spec.damageType} onValueChange={(v) => updateWeaponDraft((d) => { d.spec.damageType = v as DamageType; })}>
											<Select.Trigger />
											<Select.Content>{Object.values(DamageType).map((v) => <Select.Item key={v} value={v}>{v}</Select.Item>)}</Select.Content>
										</Select.Root>
									</Field>
									<Field label="基础伤害">
										<TextField.Root type="number" value={String(weaponDraft.spec.damage)} onChange={(e) => updateWeaponDraft((d) => { d.spec.damage = Number(e.target.value) || 0; })} />
									</Field>
								</div>
								<div className="lw__grid lw__grid--4">
									<Field label="最大射程">
										<TextField.Root type="number" value={String(weaponDraft.spec.range)} onChange={(e) => updateWeaponDraft((d) => { d.spec.range = Number(e.target.value) || 0; })} />
									</Field>
									<Field label="最小射程">
										<TextField.Root type="number" value={String(weaponDraft.spec.minRange ?? 0)} onChange={(e) => updateWeaponDraft((d) => { d.spec.minRange = Number(e.target.value) || 0; })} />
									</Field>
									<Field label="冷却时间">
										<TextField.Root type="number" value={String(weaponDraft.spec.cooldown ?? 0)} onChange={(e) => updateWeaponDraft((d) => { d.spec.cooldown = Number(e.target.value) || 0; })} />
									</Field>
									<Field label="辐能/发">
										<TextField.Root type="number" value={String(weaponDraft.spec.fluxCostPerShot)} onChange={(e) => updateWeaponDraft((d) => { d.spec.fluxCostPerShot = Number(e.target.value) || 0; })} />
									</Field>
									<Field label="弹丸/发">
										<TextField.Root type="number" value={String(weaponDraft.spec.projectilesPerShot ?? 1)} onChange={(e) => updateWeaponDraft((d) => { d.spec.projectilesPerShot = Number(e.target.value) || 1; })} />
									</Field>
									<Field label="连发次数">
										<TextField.Root type="number" value={String(weaponDraft.spec.burstCount ?? 1)} onChange={(e) => updateWeaponDraft((d) => { d.spec.burstCount = Number(e.target.value) || 1; })} />
									</Field>
									<Field label="OP 成本">
										<TextField.Root type="number" value={String(weaponDraft.spec.opCost ?? 0)} onChange={(e) => updateWeaponDraft((d) => { d.spec.opCost = Number(e.target.value) || 0; })} />
									</Field>
									<Field label="多目标射击">
										<Select.Root value={weaponDraft.spec.allowsMultipleTargets ? "YES" : "NO"} onValueChange={(v) => updateWeaponDraft((d) => { d.spec.allowsMultipleTargets = v === "YES"; })}>
											<Select.Trigger />
											<Select.Content>
												<Select.Item value="NO">否</Select.Item>
												<Select.Item value="YES">是</Select.Item>
											</Select.Content>
										</Select.Root>
									</Field>
								</div>
							</Section>

							<Section title="标签" sub={tags.length ? `${tags.length} 个` : "未添加"}>
								<div className="lw__tag-row">
									{tags.map((tag) => (
										<Badge key={tag} size="1">
											{tag}
											<button
												type="button"
												className="lw__tag-x"
												aria-label={`移除标签 ${tag}`}
												onClick={() => updateWeaponDraft((d) => { d.spec.tags = (d.spec.tags ?? []).filter((t) => t !== tag); })}
											>
												<Trash2 size={10} />
											</button>
										</Badge>
									))}
									<Select.Root
										value=""
										onValueChange={(v) => {
											if (!v) return;
											const tag = v as WeaponTag;
											if (!weaponDraft.spec.tags?.includes(tag)) {
												updateWeaponDraft((d) => { d.spec.tags = [...(d.spec.tags ?? []), tag]; });
											}
										}}
									>
										<Select.Trigger placeholder="添加标签" />
										<Select.Content>{WeaponTagValues.filter((v) => !tags.includes(v)).map((v) => <Select.Item key={v} value={v}>{v}</Select.Item>)}</Select.Content>
									</Select.Root>
								</div>
							</Section>

							<Section
								title="贴图"
								sub={weaponDraft.spec.texture?.assetId ? "已设置" : "未设置"}
								actions={<Text size="1" className="lw__muted-note">{weaponImageDimensions ? `${weaponImageDimensions.w} x ${weaponImageDimensions.h}` : "—"}</Text>}
							>
								<PaintPanel
									hasTexture={Boolean(weaponDraft.spec.texture?.assetId)}
									uploading={isUploadingWeaponTexture}
									dragOver={weaponDragOver}
									paint={{ color: weaponKeyColor, tolerance: weaponKeyTolerance }}
									onPaintColor={setWeaponKeyColor}
									onPaintTolerance={setWeaponKeyTolerance}
									offsetX={weaponDraft.spec.texture?.offsetX ?? 0}
									offsetY={weaponDraft.spec.texture?.offsetY ?? 0}
									scale={weaponDraft.spec.texture?.scale ?? 1}
									scaleMin={weaponScaleMin}
									scaleMax={weaponScaleMax}
									scaleStep={weaponScaleStep}
									previewUrl={weaponTexturePreviewUrl}
									onOffsetX={(value) => updateWeaponTexture({ offsetX: value })}
									onOffsetY={(value) => updateWeaponTexture({ offsetY: value })}
									onScale={(value) => updateWeaponTexture({ scale: value })}
									onPickFile={() => weaponTextureInputRef.current?.click()}
									onRemoveTexture={removeWeaponTexture}
									inputRef={weaponTextureInputRef}
									onFile={(file) => void handleWeaponTextureUpload(file)}
								/>
							</Section>
						</>
					)}
				</div>
			</>
		);
	};

	const renderPreview = () => (
		<>
			<div className="lw__edit-head">
				<div className="lw__edit-head-row">
					<Text size="2" weight="bold">预览</Text>
					{activeDirty ? <Badge size="1" color="orange">未保存</Badge> : <Badge size="1" color="gray" variant="soft">已同步</Badge>}
				</div>
				<div className="lw__preview-meta">
					<Text size="1" className="lw__preview-name">{activeName}</Text>
				</div>
			</div>
			<div className="lw__colbody">
				{activeTopTab === "ship" ? (
					shipDraft ? (
						<>
							<div className="lw__preview-body">
								<MiniShipPreview
									token={shipDraft}
									zoom={shipPreviewZoom}
									onZoomChange={setShipPreviewZoom}
									texturePreviewUrl={shipColorKeyPreviewUrl}
									onTextureOffsetChange={(dx, dy) => {
										const currentX = shipDraft.spec.texture?.offsetX ?? 0;
										const currentY = shipDraft.spec.texture?.offsetY ?? 0;
										updateShipTexture({ offsetX: Math.round(currentX + dx), offsetY: Math.round(currentY + dy) });
									}}
								/>
								<div className="lw__zoom-row">
									<Button size="1" variant="ghost" aria-label="缩小预览" onClick={() => setShipPreviewZoom(Math.max(0.2, shipPreviewZoom - 0.25))}>-</Button>
									<Button size="1" variant="ghost" title="重置缩放" className="lw__zoom-value" onClick={() => setShipPreviewZoom(1)}>{shipPreviewZoom.toFixed(2)}x</Button>
									<Button size="1" variant="ghost" aria-label="放大预览" onClick={() => setShipPreviewZoom(Math.min(4, shipPreviewZoom + 0.25))}>+</Button>
								</div>
							</div>
							<Text size="1" className="lw__muted-note">滚轮缩放，拖动贴图对齐船体。</Text>
							<Text size="1" className="lw__muted-note">
								偏移 X {shipDraft.spec.texture?.offsetX ?? 0} / Y {shipDraft.spec.texture?.offsetY ?? 0} / 缩放 {(shipDraft.spec.texture?.scale ?? 1).toFixed(2)}
							</Text>
						</>
					) : (
						<StateBlock grow icon={<ImageOff size={22} />} title="没有可预览的舰船" hint="先从左侧存档列表选择" />
					)
				) : weaponDraft ? (
					<>
						<div className="lw__preview-body">
							<MiniWeaponPreview
								weapon={weaponDraft}
								texturePreviewUrl={weaponColorKeyPreviewUrl}
								zoom={weaponPreviewZoom}
								onZoomChange={setWeaponPreviewZoom}
								onTextureOffsetChange={(dx, dy) => {
									const currentX = weaponDraft.spec.texture?.offsetX ?? 0;
									const currentY = weaponDraft.spec.texture?.offsetY ?? 0;
									updateWeaponTexture({ offsetX: Math.round(currentX + dx), offsetY: Math.round(currentY + dy) });
								}}
							/>
							<div className="lw__zoom-row">
								<Button size="1" variant="ghost" aria-label="缩小预览" onClick={() => setWeaponPreviewZoom(Math.max(0.2, weaponPreviewZoom - 0.25))}>-</Button>
								<Button size="1" variant="ghost" title="重置缩放" className="lw__zoom-value" onClick={() => setWeaponPreviewZoom(1)}>{weaponPreviewZoom.toFixed(2)}x</Button>
								<Button size="1" variant="ghost" aria-label="放大预览" onClick={() => setWeaponPreviewZoom(Math.min(4, weaponPreviewZoom + 0.25))}>+</Button>
							</div>
						</div>
						<Text size="1" className="lw__muted-note">滚轮缩放，拖动贴图对齐准星。</Text>
						<Text size="1" className="lw__muted-note">
							偏移 X {weaponDraft.spec.texture?.offsetX ?? 0} / Y {weaponDraft.spec.texture?.offsetY ?? 0} / 缩放 {(weaponDraft.spec.texture?.scale ?? 1).toFixed(2)}
						</Text>
					</>
				) : (
					<StateBlock grow icon={<ImageOff size={22} />} title="没有可预览的武器" hint="先从左侧存档列表选择" />
				)}
			</div>
		</>
	);

	const activePreviewId = activeTopTab === "ship" ? selectedShipBuildId : selectedWeaponBuildId;

	return (
		<div className="lw">
			<div className="lw__topbar">
				<Tabs.Root value={activeTopTab} onValueChange={switchTab}>
					<Tabs.List>
						<Tabs.Trigger value="ship">舰船</Tabs.Trigger>
						<Tabs.Trigger value="weapon">武器</Tabs.Trigger>
					</Tabs.List>
				</Tabs.Root>
				<Text size="1" className="lw__topbar-note">
					{activeTopTab === "ship" ? `${shipBuilds.length} 艘存档 / ${shipPresets.length} 个预设` : `${weaponBuilds.length} 门存档 / ${weaponPresets.length} 个预设`}
				</Text>
			</div>

			{loadError && <ErrorLine message={`加载失败：${loadError}`} onRetry={() => { setIsLoading(true); void reloadData(); }} />}

			<div className="lw__stage">
				<div className="lw__layout">
					<div className="lw__col lw__col--library" aria-label="存档库">
						{activeTopTab === "ship" ? renderShipLibrary() : renderWeaponLibrary()}
					</div>
					<div
						className={`lw__col lw__col--editor${(activeTopTab === "ship" ? shipDragOver : weaponDragOver) ? " lw__col--drop" : ""}`}
						aria-label="编辑区"
						onDragOver={handleDragOver}
						onDragEnter={(e) => {
							e.preventDefault();
							if (activeTopTab === "ship") setShipDragOver(true);
							else setWeaponDragOver(true);
						}}
						onDragLeave={(e) => {
							if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
							setShipDragOver(false);
							setWeaponDragOver(false);
						}}
						onDrop={activeTopTab === "ship" ? handleShipDrop : handleWeaponDrop}
					>
						{activeTopTab === "ship" ? renderShipEditor() : renderWeaponEditor()}
					</div>
					<div className="lw__col lw__col--preview" aria-label="预览区">
						{renderPreview()}
					</div>
				</div>
			</div>

			<div className="lw__savebar">
				<div className="lw__savebar-info">
					{activeDirty ? <Badge size="1" color="orange">未保存的修改</Badge> : <Badge size="1" color="gray" variant="soft">没有修改</Badge>}
					<Text size="1" className="lw__muted-note">
						{activePreviewId ? `当前：${activeName}` : `未选择${activeTopTab === "ship" ? "舰船" : "武器"}`}
					</Text>
					<Text size="1" className="lw__shortcut">Ctrl+S 保存</Text>
				</div>
				<div className="lw__savebar-actions">
					<Button
						size="2"
						variant="soft"
						color="gray"
						onClick={resetActiveDraft}
						disabled={!activeDirty || activeSaving}
					>
						复位
					</Button>
					<Button
						size="2"
						onClick={() => { if (activeTopTab === "ship") void saveShip(); else void saveWeapon(); }}
						disabled={!activeDirty || activeSaving}
					>
						{activeSaving ? <Loader size={14} className="radix-spin" /> : <Save size={14} />}
						{activeSaving ? "保存中" : "保存"}
					</Button>
				</div>
			</div>
		</div>
	);
};

export default LoadoutWorkspace;
