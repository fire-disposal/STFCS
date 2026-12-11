/**
 * FactionWorkspace - 派系工坊（整页工作区）
 *
 * 左侧浏览全局派系（预设/自定义，可删除自己的派系），右侧创建派系：
 * 名称、颜色、旗帜上传（自动裁剪正方形）、从预览取色、实时卡片预览。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Card, Flex, Text, TextField } from "@radix-ui/themes";
import { ImagePlus, Loader2, Pipette, Plus, RefreshCw, Trash2, Undo2, X } from "lucide-react";
import type { SocketNetworkManager } from "@/network";
import type { FactionDef } from "@vt/data";
import { notify } from "@/ui/shared/Notification";
import { textureManager } from "@/renderer/systems/TextureManager";
import "./faction-workspace.css";

interface Props {
	networkManager: SocketNetworkManager;
	playerId: string | null;
}

const DEFAULT_COLOR = "#4a9eff";
const NAME_MAX = 24;
const HEX_RE = /^#[0-9a-f]{6}$/i;

function rgbToHex(r: number, g: number, b: number): string {
	const toHex = (v: number) => v.toString(16).padStart(2, "0");
	return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function cropSquareFromImage(img: HTMLImageElement, size: number): string | null {
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext("2d");
	if (!ctx) return null;
	const side = Math.min(img.naturalWidth, img.naturalHeight);
	const sx = (img.naturalWidth - side) / 2;
	const sy = (img.naturalHeight - side) / 2;
	ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
	return canvas.toDataURL("image/png");
}

function errorMessage(e: unknown, fallback: string): string {
	if (e instanceof Error && e.message) return e.message;
	if (e && typeof e === "object" && "message" in e && typeof e.message === "string" && e.message) {
		return e.message;
	}
	return fallback;
}

export const FactionWorkspace: React.FC<Props> = ({ networkManager, playerId }) => {
	const [factions, setFactions] = useState<FactionDef[]>([]);
	const [flagUrls, setFlagUrls] = useState<Record<string, string>>({});
	const [loadingList, setLoadingList] = useState(true);
	const [listError, setListError] = useState<string | null>(null);

	const [name, setName] = useState("");
	const [color, setColor] = useState(DEFAULT_COLOR);
	const [colorText, setColorText] = useState(DEFAULT_COLOR);
	const [colorError, setColorError] = useState<string | null>(null);
	const [flagPreview, setFlagPreview] = useState<string | null>(null);
	const [creating, setCreating] = useState(false);
	const [createError, setCreateError] = useState<string | null>(null);
	const [picking, setPicking] = useState(false);
	const [pickHint, setPickHint] = useState<string | null>(null);

	const [confirmId, setConfirmId] = useState<string | null>(null);
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [deleteError, setDeleteError] = useState<string | null>(null);

	const fileRef = useRef<HTMLInputElement>(null);
	const previewRef = useRef<HTMLImageElement>(null);
	const nameRef = useRef<HTMLInputElement>(null);
	const colorFieldRef = useRef<HTMLInputElement>(null);
	const confirmDefaultRef = useRef<HTMLButtonElement>(null);
	const armedRef = useRef<string | null>(null);
	const cursorRef = useRef({ x: 0.5, y: 0.5 });
	const crosshairRef = useRef<HTMLSpanElement>(null);

	const trimmedName = name.trim();
	const nameError = useMemo(() => {
		if (!name) return null;
		if (!trimmedName) return "名称不能只有空格";
		if (trimmedName.length > NAME_MAX) return `名称最多 ${NAME_MAX} 个字符`;
		return null;
	}, [name, trimmedName]);
	const colorValid = HEX_RE.test(color);

	const loadFactions = useCallback(async () => {
		setLoadingList(true);
		setListError(null);
		try {
			const res = await networkManager.request("faction:list", {});
			const list = res.factions ?? [];
			const urls: Record<string, string> = {};
			for (const f of list) {
				if (f.flagAssetId) urls[f.$id] = textureManager.getTextureUrl(f.flagAssetId);
			}
			setFactions(list);
			setFlagUrls(urls);
		} catch (e) {
			setListError(errorMessage(e, "派系列表加载失败"));
		} finally {
			setLoadingList(false);
		}
	}, [networkManager]);

	useEffect(() => { void loadFactions(); }, [loadFactions]);

	const exitPicking = useCallback(() => {
		setPicking(false);
		setPickHint(null);
	}, []);

	const pickRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (picking && !flagPreview) exitPicking();
	}, [picking, flagPreview, exitPicking]);

	// 取色模式：焦点移到旗帜上，Esc 或失焦退出
	useEffect(() => {
		if (!picking) return;
		pickRef.current?.focus();
	}, [picking]);

	// 删除二次确认：进入时聚焦确认按钮，Esc 取消
	useEffect(() => {
		if (!confirmId) return;
		confirmDefaultRef.current?.focus();
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				setConfirmId(null);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [confirmId]);

	const setColorSafe = useCallback((next: string) => {
		if (!HEX_RE.test(next)) return;
		setColor(next);
		setColorText(next);
		setColorError(null);
	}, []);

	const onColorTextChange = useCallback((raw: string) => {
		const v = raw.startsWith("#") ? raw : raw ? `#${raw}` : "";
		setColorText(v);
		if (HEX_RE.test(v)) {
			setColor(v.toLowerCase());
			setColorError(null);
		} else {
			setColorError("颜色需为 #RRGGBB 十六进制");
		}
	}, []);

	const onFileSelected = useCallback((file: File) => {
		setPickHint(null);
		setFlagPreview(null);
		setCreateError(null);
		const reader = new FileReader();
		reader.onerror = () => notify.error("图片读取失败");
		reader.onload = () => {
			const img = new Image();
			img.onerror = () => notify.error("无法解析该图片");
			img.onload = () => {
				const cropped = cropSquareFromImage(img, 128);
				if (!cropped) {
					notify.error("图片处理失败");
					return;
				}
				setFlagPreview(cropped);
			};
			img.src = reader.result as string;
		};
		reader.readAsDataURL(file);
	}, []);

	const openFilePicker = useCallback(() => {
		if (picking) return;
		fileRef.current?.click();
	}, [picking]);

	const clearFlag = useCallback(() => {
		exitPicking();
		setFlagPreview(null);
		if (fileRef.current) fileRef.current.value = "";
	}, [exitPicking]);

	/** 取色：相对预览图的坐标（0~1） */
	const pickAt = useCallback((ux: number, uy: number) => {
		const img = previewRef.current;
		if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
		const canvas = document.createElement("canvas");
		canvas.width = img.naturalWidth;
		canvas.height = img.naturalHeight;
		const ctx = canvas.getContext("2d", { willReadFrequently: true });
		if (!ctx) return;
		ctx.drawImage(img, 0, 0);
		const x = Math.min(img.naturalWidth - 1, Math.max(0, Math.floor(ux * img.naturalWidth)));
		const y = Math.min(img.naturalHeight - 1, Math.max(0, Math.floor(uy * img.naturalHeight)));
		const pixel = ctx.getImageData(x, y, 1, 1).data;
		setColorSafe(rgbToHex(pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0));
		exitPicking();
		window.requestAnimationFrame(() => colorFieldRef.current?.focus());
	}, [setColorSafe, exitPicking]);

	const handlePickKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
		const img = previewRef.current;
		if (!img) return;
		const cur = cursorRef.current;
		const stepX = 1 / Math.max(1, img.naturalWidth);
		const stepY = 1 / Math.max(1, img.naturalHeight);
		let next: { x: number; y: number };
		switch (e.key) {
			case "Escape":
				e.preventDefault();
				exitPicking();
				return;
			case "ArrowLeft": next = { x: cur.x - stepX, y: cur.y }; break;
			case "ArrowRight": next = { x: cur.x + stepX, y: cur.y }; break;
			case "ArrowUp": next = { x: cur.x, y: cur.y - stepY }; break;
			case "ArrowDown": next = { x: cur.x, y: cur.y + stepY }; break;
			case "Enter":
			case " ":
				e.preventDefault();
				pickAt(cur.x, cur.y);
				return;
			default:
				return;
		}
		e.preventDefault();
		next.x = Math.min(1, Math.max(0, next.x));
		next.y = Math.min(1, Math.max(0, next.y));
		cursorRef.current = next;
		if (crosshairRef.current) {
			crosshairRef.current.style.left = `${next.x * 100}%`;
			crosshairRef.current.style.top = `${next.y * 100}%`;
		}
		setPickHint(`取样点 ${Math.round(next.x * 100)}% ${Math.round(next.y * 100)}%，Enter 确认`);
	}, [pickAt, exitPicking]);

	const resetForm = useCallback(() => {
		setName("");
		setColor(DEFAULT_COLOR);
		setColorText(DEFAULT_COLOR);
		setColorError(null);
		setFlagPreview(null);
		setCreateError(null);
		exitPicking();
		if (fileRef.current) fileRef.current.value = "";
	}, [exitPicking]);

	const handleCreate = useCallback(async () => {
		if (creating) return;
		if (!trimmedName) {
			nameRef.current?.focus();
			return;
		}
		if (trimmedName.length > NAME_MAX) {
			nameRef.current?.focus();
			return;
		}
		if (!colorValid) {
			colorFieldRef.current?.focus();
			return;
		}
		setCreating(true);
		setCreateError(null);
		try {
			const flagData = flagPreview ? flagPreview.split(",")[1] : undefined;
			await networkManager.request("edit:faction:create", {
				name: trimmedName,
				color,
				flagData,
			});
			notify.success(`已创建派系 ${trimmedName}`);
			resetForm();
			await loadFactions();
			nameRef.current?.focus();
		} catch (e) {
			setCreateError(errorMessage(e, "创建失败"));
		} finally {
			setCreating(false);
		}
	}, [creating, trimmedName, colorValid, color, flagPreview, networkManager, resetForm, loadFactions]);

	const handleConfirmDelete = useCallback(async () => {
		if (!confirmId || deletingId) return;
		const fid = confirmId;
		if (armedRef.current !== fid) {
			armedRef.current = fid;
			setDeletingId(fid);
			setDeleteError(null);
			try {
				await networkManager.request("edit:faction:delete", { factionId: fid });
				armedRef.current = null;
				setConfirmId(null);
				setDeletingId(null);
				await loadFactions();
			} catch (e) {
				armedRef.current = null;
				setDeletingId(null);
				setDeleteError(errorMessage(e, "删除失败"));
			}
		}
	}, [confirmId, deletingId, networkManager, loadFactions]);

	const createDisabledReason = creating
		? "正在创建"
		: !trimmedName
			? "填写派系名称后可创建"
			: nameError
				? nameError
				: !colorValid
					? "颜色格式不正确"
					: null;

	const previewName = trimmedName || "新派系";

	return (
		<div className="faction-ws">
			{/* 左：派系列表 */}
			<section className="faction-ws__pane faction-ws__pane--list" aria-label="派系列表">
				<header className="faction-ws__pane-head">
					<Flex direction="column" gap="0" className="faction-ws__pane-titles">
						<Text size="2" weight="bold">全部派系</Text>
						<Text size="1" color="gray">
							{loadingList && factions.length === 0
								? "加载中"
								: `${factions.length} 个，自定义 ${factions.filter((f) => !f.$id.startsWith("preset:")).length} 个`}
						</Text>
					</Flex>
					<Button size="1" variant="soft" onClick={() => void loadFactions()} disabled={loadingList} aria-label="刷新派系列表">
						{loadingList ? <Loader2 size={12} className="faction-ws__spin" /> : <RefreshCw size={12} />}
						刷新
					</Button>
				</header>

				{deleteError && (
					<div className="faction-ws__alert faction-ws__alert--error" role="alert">{deleteError}</div>
				)}

				<div className="faction-ws__scroll faction-ws__list" role="list">
					{loadingList && factions.length === 0 && (
						<div className="faction-ws__list-loading" aria-live="polite">
							<Loader2 size={16} className="faction-ws__spin" />
							<Text size="1" color="gray">正在加载派系列表</Text>
						</div>
					)}

					{!loadingList && listError && (
						<div className="faction-ws__empty faction-ws__empty--error" role="alert">
							<Text size="2">{listError}</Text>
							<Button size="1" variant="soft" onClick={() => void loadFactions()}>
								<RefreshCw size={12} /> 重试
							</Button>
						</div>
					)}

					{!loadingList && !listError && factions.length === 0 && (
						<div className="faction-ws__empty">
							<Text size="2">还没有任何派系</Text>
							<Text size="1" color="gray">在右侧创建第一个派系，名称与颜色必填</Text>
						</div>
					)}

					{factions.map((f) => {
						const url = flagUrls[f.$id];
						const preset = f.$id.startsWith("preset:");
						const owned = !preset && !!playerId && f.ownerId === playerId;
						const confirming = confirmId === f.$id;
						const busy = deletingId === f.$id;
						return (
							<div key={f.$id} className="faction-ws__row" role="listitem">
								<span className="faction-ws__swatch" aria-hidden="true"
									style={url ? undefined : { background: f.color }}>
									{url
										? <img src={url} alt="" className="faction-ws__swatch-img" />
										: <span className="faction-ws__swatch-char">{f.name.charAt(0)}</span>}
								</span>
								<div className="faction-ws__row-main">
									<Text size="2" className="faction-ws__row-name" title={f.name}>{f.name}</Text>
									<Text size="1" color="gray" className="faction-ws__row-meta">
										{f.ownerName || "无所有者"}
									</Text>
								</div>
								<Badge size="1" variant="soft" color={preset ? "gray" : "blue"}>
									{preset ? "预设" : "自定义"}
								</Badge>
								{owned && !confirming && (
									<Button
										size="1"
										variant="ghost"
										color="red"
										aria-label={`删除派系 ${f.name}`}
										title="删除派系"
										onClick={() => { setDeleteError(null); setConfirmId(f.$id); }}
									>
										<Trash2 size={12} />
									</Button>
								)}
								{owned && confirming && (
									<div className="faction-ws__confirm" role="group" aria-label={`确认删除 ${f.name}`}>
										<Text size="1" color="gray" className="faction-ws__confirm-text">删除后不可恢复</Text>
										<Flex gap="1">
											<Button size="1" variant="ghost" onClick={() => setConfirmId(null)} disabled={busy}>
												取消
											</Button>
											<Button
												size="1"
												color="red"
												ref={confirmDefaultRef}
												onClick={() => void handleConfirmDelete()}
												disabled={busy}
											>
												{busy ? <Loader2 size={12} className="faction-ws__spin" /> : <Trash2 size={12} />}
												{busy ? "删除中" : "确认删除"}
											</Button>
										</Flex>
									</div>
								)}
							</div>
						);
					})}
				</div>
			</section>

			{/* 右：创建 + 预览 */}
			<section className="faction-ws__pane faction-ws__pane--create" aria-label="创建派系">
				<div className="faction-ws__scroll faction-ws__create-scroll">
					<div className="faction-ws__create">
						<Card className="faction-ws__card">
							<Flex justify="between" align="center" mb="3">
								<Text size="2" weight="bold">创建新派系</Text>
								<Button size="1" variant="ghost" onClick={resetForm} disabled={creating || (!name && !flagPreview && color === DEFAULT_COLOR)}>
									清空
								</Button>
							</Flex>

							<div className="faction-ws__create-body">
								{/* 预览卡片 */}
								<div className="faction-ws__preview-col">
									<div className="faction-ws__preview-card" style={{ borderColor: color }}>
										<div
											ref={pickRef}
											className={picking ? "faction-ws__preview-flag faction-ws__preview-flag--picking" : "faction-ws__preview-flag"}
											style={{ background: color }}
											tabIndex={picking ? 0 : undefined}
											role={picking ? "application" : undefined}
											aria-label={picking ? "旗帜取色区域，方向键移动取样点，Enter 确认，Esc 退出" : undefined}
											onKeyDown={picking ? handlePickKeyDown : undefined}
											onBlur={picking ? exitPicking : undefined}
											onClick={picking ? (e) => {
												const r = e.currentTarget.getBoundingClientRect();
												if (r.width <= 0 || r.height <= 0) return;
												pickAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
											} : undefined}
										>
											{flagPreview
												? <img ref={previewRef} src={flagPreview} alt="旗帜预览" className="faction-ws__preview-img" draggable={false} />
												: <span className="faction-ws__preview-char">{previewName.charAt(0)}</span>}
											{picking && <span ref={crosshairRef} className="faction-ws__crosshair" aria-hidden="true" />}
										</div>
										<div className="faction-ws__preview-meta">
											<Text size="2" weight="bold" className="faction-ws__preview-name">{previewName}</Text>
											<span className="faction-ws__preview-color" style={{ background: color }} aria-hidden="true" />
											<Text size="1" color="gray">{colorValid ? color : "颜色无效"}</Text>
										</div>
									</div>

									<div className="faction-ws__flag-actions">
										<input
											ref={fileRef}
											type="file"
											accept="image/png,image/jpeg,image/webp"
											hidden
											tabIndex={-1}
											aria-hidden="true"
											onChange={(e) => {
												const file = e.target.files?.[0];
												if (file) onFileSelected(file);
												e.target.value = "";
											}}
										/>
										<Button
											size="1"
											variant="soft"
											onClick={openFilePicker}
											disabled={picking || creating}
											aria-label={flagPreview ? "更换旗帜" : "上传旗帜"}
										>
											<ImagePlus size={12} /> {flagPreview ? "更换旗帜" : "上传旗帜"}
										</Button>
										{flagPreview && (
											<Button size="1" variant="ghost" color="gray" onClick={clearFlag} disabled={creating}>
												<X size={12} /> 移除
											</Button>
										)}
									</div>

									{flagPreview && (
										<div className="faction-ws__pick">
											{picking ? (
												<Flex gap="1" wrap="wrap" align="center">
													<Button size="1" variant="solid" onClick={exitPicking} data-magnetic>
														<Undo2 size={12} /> 退出取色
													</Button>
													<Text size="1" color="gray">点击旗帜取色，方向键移动，Enter 确认，Esc 退出</Text>
												</Flex>
											) : (
												<Button
													size="1"
													variant="soft"
													onClick={() => { setPicking(true); setPickHint(null); }}
													disabled={creating}
													aria-pressed={false}
													aria-label="从预览取色"
												>
													<Pipette size={12} /> 从预览取色
												</Button>
											)}
										</div>
									)}

									{pickHint && <Text size="1" color="gray" aria-live="polite">{pickHint}</Text>}
								</div>

								{/* 表单 */}
								<div className="faction-ws__form-col">
									<label className="faction-ws__label" htmlFor="faction-ws-name">
										名称 <span className="faction-ws__req">必填</span>
									</label>
									<TextField.Root
										id="faction-ws-name"
										ref={nameRef}
										size="2"
										value={name}
										maxLength={NAME_MAX + 8}
										placeholder="例如 远星议会"
										onChange={(e) => { setName(e.target.value); setCreateError(null); }}
										onKeyDown={(e) => {
											if (e.key === "Enter" && !e.nativeEvent.isComposing) {
												e.preventDefault();
												void handleCreate();
											}
										}}
										aria-invalid={!!nameError}
										aria-describedby="faction-ws-name-help"
										disabled={creating}
									/>
									<Text id="faction-ws-name-help" size="1" color={nameError ? "red" : "gray"} aria-live="polite">
										{nameError ?? `${trimmedName.length}/${NAME_MAX}，回车可直接创建`}
									</Text>

									<label className="faction-ws__label" htmlFor="faction-ws-color">
										主题色 <span className="faction-ws__req">必填</span>
									</label>
									<Flex gap="2" align="center">
										<input
											ref={colorFieldRef}
											id="faction-ws-color"
											type="color"
											className="faction-ws__color-input"
											value={colorValid ? color : DEFAULT_COLOR}
											onChange={(e) => setColorSafe(e.target.value)}
											disabled={creating}
											aria-label="选择主题色"
										/>
										<TextField.Root
											size="2"
											className="faction-ws__hex"
											value={colorText}
											maxLength={7}
											onChange={(e) => onColorTextChange(e.target.value)}
											onBlur={() => {
												if (HEX_RE.test(colorText)) return;
												setColorText(color);
												setColorError(null);
											}}
											aria-invalid={!!colorError}
											aria-describedby="faction-ws-color-help"
											aria-label="主题色十六进制值"
											disabled={creating}
										/>
										<Button size="1" variant="ghost" onClick={() => setColorSafe(DEFAULT_COLOR)} disabled={creating || color === DEFAULT_COLOR}>
											默认色
										</Button>
									</Flex>
									<Text id="faction-ws-color-help" size="1" color={colorError ? "red" : "gray"} aria-live="polite">
										{colorError ?? "格式 #RRGGBB，可从旗帜取色"}
									</Text>

									<div className="faction-ws__submit">
										{createDisabledReason && (
											<Text size="1" color="gray" className="faction-ws__submit-reason">{createDisabledReason}</Text>
										)}
										<Button
											size="2"
											onClick={() => void handleCreate()}
											disabled={!!createDisabledReason}
											data-magnetic
										>
											{creating ? <Loader2 size={14} className="faction-ws__spin" /> : <Plus size={14} />}
											{creating ? "创建中" : "创建派系"}
										</Button>
									</div>
									{createError && (
										<div className="faction-ws__alert faction-ws__alert--error" role="alert">{createError}</div>
									)}
								</div>
							</div>
						</Card>

						<Card className="faction-ws__card faction-ws__tips">
							<Text size="1" weight="bold" color="gray">上传说明</Text>
							<ul>
								<li>支持 PNG、JPEG、WebP，图片会自动居中裁剪为正方形</li>
								<li>旗帜留空则使用主题色与名称首字</li>
								<li>取色模式下点旗帜任一点，取到的颜色直接写入主题色</li>
								<li>预设派系不可删除，只能删除自己创建的自定义派系</li>
							</ul>
						</Card>
					</div>
				</div>
			</section>
		</div>
	);
};

export default FactionWorkspace;
