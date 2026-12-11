/**
 * RealityEditSidebarPanel - 现实修改面板（简化版）
 */

import React, { useCallback, useEffect, useState } from "react";
import {
	Button,
	Select,
	Switch,
	Tabs,
	TextArea,
	TextField,
} from "@radix-ui/themes";
import { Save, Trash2, Code, Crosshair, Move, RotateCcw } from "lucide-react";
import type { CombatToken, TokenRuntime, TokenSpec } from "@vt/data";
import { notify } from "@/ui/shared/Notification";
import { useGameAction } from "@/hooks/useGameAction";
import { useSelectedShip } from "@/hooks/useSelectedShip";
import { useConnectedPlayers } from "@/state/stores/gameStore";
import "./fixed-sidebar-panels.css";

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
interface RealityEditSidebarPanelProps {
}

function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

function extractRuntimeDraft(ship: CombatToken): TokenRuntime {
	const r = ship.runtime;
	return {
		position: { x: r.position?.x ?? 0, y: r.position?.y ?? 0 },
		heading: r.heading ?? 0,
		hull: r.hull ?? ship.spec.maxHitPoints,
		armor: (r.armor ?? Array(6).fill(ship.spec.armorMaxPerQuadrant)) as [number, number, number, number, number, number],
		fluxSoft: r.fluxSoft ?? 0,
		fluxHard: r.fluxHard ?? 0,
		shield: r.shield ? { ...r.shield } : undefined,
		overloaded: r.overloaded ?? false,
		overloadTime: r.overloadTime ?? 1,
		destroyed: r.destroyed ?? false,
		movement: r.movement ? { ...r.movement } : undefined,
		hasFired: r.hasFired ?? false,
		weapons: r.weapons ? clone(r.weapons) : undefined,
		modifiers: r.modifiers ? clone(r.modifiers) : undefined,
		actionSequence: r.actionSequence ?? 0,
		faction: r.faction,
		venting: r.venting ?? false,
		displayName: r.displayName,
	};
}

function extractSpecDraft(ship: CombatToken): Partial<TokenSpec> {
	const s = ship.spec;
	return {
		maxHitPoints: s.maxHitPoints,
		armorMaxPerQuadrant: s.armorMaxPerQuadrant,
		fluxCapacity: s.fluxCapacity,
		fluxDissipation: s.fluxDissipation,
		maxSpeed: s.maxSpeed,
		maxTurnRate: s.maxTurnRate,
		width: s.width,
		length: s.length,
	};
}

export const RealityEditSidebarPanel: React.FC<RealityEditSidebarPanelProps> = () => {
	const { send } = useGameAction();
	const ship = useSelectedShip();

	const [editMode, setEditMode] = useState(false);
	const playerList = useConnectedPlayers();

	const [activeTab, setActiveTab] = useState("runtime");
	const [runtimeDraft, setRuntimeDraft] = useState<TokenRuntime | null>(null);
	const [specDraft, setSpecDraft] = useState<Partial<TokenSpec> | null>(null);
	const [jsonText, setJsonText] = useState("");
	const [jsonError, setJsonError] = useState<string | null>(null);
	const [selectedOwnerId, setSelectedOwnerId] = useState<string>("__none__");


	useEffect(() => {
		if (!ship) return;
		setRuntimeDraft(extractRuntimeDraft(ship));
		setSpecDraft(extractSpecDraft(ship));
		setJsonText(JSON.stringify(ship, null, 2));
		setJsonError(null);
		setSelectedOwnerId(ship.metadata?.owner || "__none__");
	}, [ship]);

	const updateRuntime = useCallback((field: string, value: unknown) => {
		setRuntimeDraft((prev) => {
			if (!prev) return prev;
			const next = clone(prev);
			const parts = field.split("/");
			let obj: any = next;
			for (let i = 0; i < parts.length - 1; i++) {
				if (!obj[parts[i]]) obj[parts[i]] = {};
				obj = obj[parts[i]];
			}
			obj[parts[parts.length - 1]] = value;
			return next;
		});
	}, []);

	const updateRuntimeNested = useCallback((field: string, subField: string, value: unknown) => {
		setRuntimeDraft((prev) => {
			if (!prev) return prev;
			const next = clone(prev);
			const parent = (next as any)[field];
			if (parent) parent[subField] = value;
			return next;
		});
	}, []);

	const updateSpec = useCallback((field: string, value: unknown) => {
		setSpecDraft((prev) => {
			if (!prev) return prev;
			return { ...prev, [field]: value };
		});
	}, []);

	const handleReset = useCallback(() => {
		if (!ship) return;
		setRuntimeDraft(extractRuntimeDraft(ship));
		setSpecDraft(extractSpecDraft(ship));
		setJsonText(JSON.stringify(ship, null, 2));
		setJsonError(null);
		setSelectedOwnerId(ship.metadata?.owner || "__none__");
		setEditMode(false);
	}, [ship]);

	const handleSave = useCallback(async () => {
		if (!ship || !runtimeDraft) return;

		try {
			const r = runtimeDraft;
			await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/position", value: r.position });
			await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/heading", value: r.heading });
			await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/hull", value: r.hull });
			await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/armor", value: r.armor });
			await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/fluxSoft", value: r.fluxSoft });
			await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/fluxHard", value: r.fluxHard });
			await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/overloaded", value: r.overloaded });
			await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/destroyed", value: r.destroyed });
			await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/hasFired", value: r.hasFired });
			await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/venting", value: r.venting ?? false });

			if (r.shield) {
				await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/shield", value: r.shield });
			}
			if (r.movement) {
				await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/movement", value: r.movement });
			}
			if (r.weapons) {
				await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/weapons", value: r.weapons });
			}
			if (r.faction !== undefined) {
				await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/faction", value: r.faction });
			}
			if (r.displayName !== undefined) {
				await send("edit:token", { action: "modify", tokenId: ship.$id, path: "runtime/displayName", value: r.displayName });
			}

			if (specDraft) {
				for (const [key, value] of Object.entries(specDraft)) {
					if (value !== undefined && (ship.spec as any)[key] !== value) {
						await send("edit:token", { action: "modify", tokenId: ship.$id, path: `spec/${key}`, value });
					}
				}
			}

			if (selectedOwnerId !== (ship.metadata?.owner || "__none__")) {
				const newOwner = selectedOwnerId === "__none__" ? "" : selectedOwnerId;
				await send("edit:token", { action: "modify", tokenId: ship.$id, path: "metadata/owner", value: newOwner });
			}

			setEditMode(false);
		} catch (error) {
			notify.error(error instanceof Error ? error.message : "保存失败");
		}
	}, [ship, runtimeDraft, specDraft, selectedOwnerId, send]);

	const handleJsonSave = useCallback(async () => {
		if (!ship) return;
		try {
			const parsed = JSON.parse(jsonText);
			if (!parsed.$id) throw new Error("缺少 $id");
			if (!parsed.runtime) throw new Error("缺少 runtime");

			for (const [key, value] of Object.entries(parsed.runtime)) {
				await send("edit:token", { action: "modify", tokenId: ship.$id, path: `runtime/${key}`, value });
			}
			if (parsed.spec) {
				for (const [key, value] of Object.entries(parsed.spec)) {
					if (value !== undefined) {
						await send("edit:token", { action: "modify", tokenId: ship.$id, path: `spec/${key}`, value });
					}
				}
			}
			if (parsed.metadata?.owner !== undefined) {
				await send("edit:token", { action: "modify", tokenId: ship.$id, path: "metadata/owner", value: parsed.metadata.owner });
			}

			setJsonError(null);
		} catch (error) {
			setJsonError(error instanceof Error ? error.message : "JSON 解析失败");
		}
	}, [ship, jsonText, send]);

	const handleDelete = useCallback(async () => {
		if (!ship) return;
		if (!window.confirm(`确定删除舰船 "${ship.metadata?.name ?? ship.$id.slice(-6)}"？`)) return;
		try {
			await send("edit:token", { action: "remove", tokenId: ship.$id });
		} catch (error) {
			notify.error(error instanceof Error ? error.message : "删除失败");
		}
	}, [ship, send]);

	const handleQuickHeal = useCallback(async () => {
		if (!ship) return;
		try {
			await send("edit:token", { action: "restore", tokenId: ship.$id });
		} catch (error) {
			notify.error(error instanceof Error ? error.message : "修复失败");
		}
	}, [ship, send]);

	const handleQuickDamage = useCallback(async (amount: number) => {
		if (!ship) return;
		try {
			await send("edit:token", { action: "damage", tokenId: ship.$id, amount });
		} catch (error) {
			notify.error(error instanceof Error ? error.message : "伤害失败");
		}
	}, [ship, send]);

	if (!ship) {
		return (
			<div className="fsb-panel">
				<div className="fsb-title-row">
					<span className="fsb-title-row__title">修改</span>
				</div>
				<div className="fsb-sections">
					<section className="fsb-section fsb-section--fill">
						<div className="fsb-empty">
							<span>选择舰船后可编辑</span>
							<span className="fsb-hint">在画布或舰船列表中选中舰船</span>
						</div>
					</section>
				</div>
			</div>
		);
	}

	const shipLabel = ship.runtime.displayName ?? ship.metadata?.name ?? ship.$id.slice(-6);
	const jsonFixable = activeTab === "json" && editMode;

	return (
		<div className="fsb-panel">
			{/* 标题 + 编辑开关：常驻，不随表单滚动 */}
			<div className="fsb-title-row">
				<span className="fsb-title-row__title" title={shipLabel}>{shipLabel}</span>
				<span className="fsb-title-row__spacer" />
				<label className="fsb-row" style={{ gap: 4, cursor: "pointer", flexShrink: 0 }}>
					<span className="fsb-title-row__meta">编辑</span>
					<Switch size="1" checked={editMode} onCheckedChange={setEditMode} aria-label="编辑模式" />
				</label>
			</div>

			<Tabs.Root value={activeTab} onValueChange={setActiveTab}>
				<Tabs.List size="1" style={{ width: "100%" }}>
					<Tabs.Trigger value="runtime" style={{ flex: 1, justifyContent: "center" }}>
						<Move size={11} /> 状态
					</Tabs.Trigger>
					<Tabs.Trigger value="spec" style={{ flex: 1, justifyContent: "center" }}>
						<Crosshair size={11} /> 规格
					</Tabs.Trigger>
					<Tabs.Trigger value="json" style={{ flex: 1, justifyContent: "center" }}>
						<Code size={11} /> JSON
					</Tabs.Trigger>
				</Tabs.List>
			</Tabs.Root>

			{/* 表单：全高独立滚动，保存按钮不随之滚走 */}
			<div className="fsb-scroll">
				{activeTab === "runtime" && runtimeDraft && (
					<div className="fsb-sections">
						<section className="fsb-section">
							<div className="fsb-section__head">基础</div>
							<div className="fsb-section__body">
								<div className="fsb-row">
									<span className="fsb-field__label">船体</span>
									<TextField.Root
										size="1"
										type="number"
										className="fsb-input"
										value={runtimeDraft.hull}
										onChange={(e) => updateRuntime("hull", Math.max(0, Number(e.target.value) || 0))}
										disabled={!editMode}
										style={{ width: 64 }}
									/>
									<span className="fsb-hint fsb-num">/ {ship.spec.maxHitPoints}</span>
								</div>
								<div className="fsb-row">
									<span className="fsb-field__label">软辐</span>
									<TextField.Root
										size="1"
										type="number"
										className="fsb-input"
										value={runtimeDraft.fluxSoft}
										onChange={(e) => updateRuntime("fluxSoft", Math.max(0, Number(e.target.value) || 0))}
										disabled={!editMode}
										style={{ width: 64 }}
									/>
									<span className="fsb-field__label">硬辐</span>
									<TextField.Root
										size="1"
										type="number"
										className="fsb-input"
										value={runtimeDraft.fluxHard}
										onChange={(e) => updateRuntime("fluxHard", Math.max(0, Number(e.target.value) || 0))}
										disabled={!editMode}
										style={{ width: 64 }}
									/>
								</div>
							</div>
						</section>

						<section className="fsb-section">
							<div className="fsb-section__head">位置</div>
							<div className="fsb-section__body">
								<div className="fsb-row">
									<span className="fsb-field__label">X</span>
									<TextField.Root
										size="1"
										type="number"
										className="fsb-input"
										value={runtimeDraft.position.x}
										onChange={(e) => updateRuntimeNested("position", "x", Number(e.target.value) || 0)}
										disabled={!editMode}
										style={{ width: 72 }}
									/>
									<span className="fsb-field__label">Y</span>
									<TextField.Root
										size="1"
										type="number"
										className="fsb-input"
										value={runtimeDraft.position.y}
										onChange={(e) => updateRuntimeNested("position", "y", Number(e.target.value) || 0)}
										disabled={!editMode}
										style={{ width: 72 }}
									/>
								</div>
								<div className="fsb-row">
									<span className="fsb-field__label">朝向</span>
									<TextField.Root
										size="1"
										type="number"
										className="fsb-input"
										value={runtimeDraft.heading}
										onChange={(e) => updateRuntime("heading", Number(e.target.value) || 0)}
										disabled={!editMode}
										style={{ width: 72 }}
									/>
									<span className="fsb-hint">度</span>
								</div>
							</div>
						</section>

						<section className="fsb-section">
							<div className="fsb-section__head">状态</div>
							<div className="fsb-section__body">
								<div className="fsb-row" style={{ gap: 12 }}>
									<label className="fsb-row" style={{ flex: "0 0 auto", gap: 4, cursor: editMode ? "pointer" : "default" }}>
										<Switch size="1" checked={runtimeDraft.overloaded} onCheckedChange={(v) => updateRuntime("overloaded", v)} disabled={!editMode} />
										<span className="fsb-toggle__label">过载</span>
									</label>
									<label className="fsb-row" style={{ flex: "0 0 auto", gap: 4, cursor: editMode ? "pointer" : "default" }}>
										<Switch size="1" checked={runtimeDraft.destroyed} onCheckedChange={(v) => updateRuntime("destroyed", v)} disabled={!editMode} />
										<span className="fsb-toggle__label">摧毁</span>
									</label>
									<label className="fsb-row" style={{ flex: "0 0 auto", gap: 4, cursor: editMode ? "pointer" : "default" }}>
										<Switch size="1" checked={runtimeDraft.venting ?? false} onCheckedChange={(v) => updateRuntime("venting", v)} disabled={!editMode} />
										<span className="fsb-toggle__label">排热</span>
									</label>
								</div>
							</div>
						</section>

						<section className="fsb-section">
							<div className="fsb-section__head">所有者</div>
							<div className="fsb-section__body">
								<Select.Root value={selectedOwnerId} onValueChange={setSelectedOwnerId} disabled={!editMode}>
									<Select.Trigger style={{ width: "100%" }} />
									<Select.Content>
										<Select.Item value="__none__">无所有者</Select.Item>
										{playerList.map((p) => (
											<Select.Item key={p.sessionId} value={p.sessionId}>
												{p.nickname}{p.role === "HOST" && " [DM]"}
											</Select.Item>
										))}
									</Select.Content>
								</Select.Root>
							</div>
						</section>
					</div>
				)}

				{activeTab === "spec" && specDraft && (
					<div className="fsb-sections">
						<section className="fsb-section">
							<div className="fsb-section__head">战斗</div>
							<div className="fsb-section__body">
								<div className="fsb-row">
									<span className="fsb-field__label fsb-field__label--wide">最大HP</span>
									<TextField.Root size="1" type="number" className="fsb-input" value={specDraft.maxHitPoints} onChange={(e) => updateSpec("maxHitPoints", Math.max(1, Number(e.target.value) || 1))} disabled={!editMode} style={{ width: 72 }} />
								</div>
								<div className="fsb-row">
									<span className="fsb-field__label fsb-field__label--wide">护甲/象限</span>
									<TextField.Root size="1" type="number" className="fsb-input" value={specDraft.armorMaxPerQuadrant} onChange={(e) => updateSpec("armorMaxPerQuadrant", Math.max(0, Number(e.target.value) || 0))} disabled={!editMode} style={{ width: 72 }} />
								</div>
								<div className="fsb-row">
									<span className="fsb-field__label fsb-field__label--wide">辐能容量</span>
									<TextField.Root size="1" type="number" className="fsb-input" value={specDraft.fluxCapacity ?? 0} onChange={(e) => updateSpec("fluxCapacity", Math.max(0, Number(e.target.value) || 0))} disabled={!editMode} style={{ width: 72 }} />
								</div>
							</div>
						</section>

						<section className="fsb-section">
							<div className="fsb-section__head">机动</div>
							<div className="fsb-section__body">
								<div className="fsb-row">
									<span className="fsb-field__label fsb-field__label--wide">最大速度</span>
									<TextField.Root size="1" type="number" className="fsb-input" value={specDraft.maxSpeed} onChange={(e) => updateSpec("maxSpeed", Math.max(0, Number(e.target.value) || 0))} disabled={!editMode} style={{ width: 72 }} />
								</div>
								<div className="fsb-row">
									<span className="fsb-field__label fsb-field__label--wide">最大转向</span>
									<TextField.Root size="1" type="number" className="fsb-input" value={specDraft.maxTurnRate} onChange={(e) => updateSpec("maxTurnRate", Math.max(0, Number(e.target.value) || 0))} disabled={!editMode} style={{ width: 72 }} />
								</div>
							</div>
						</section>

						<section className="fsb-section">
							<div className="fsb-section__head">尺寸</div>
							<div className="fsb-section__body">
								<div className="fsb-row">
									<span className="fsb-field__label fsb-field__label--wide">长</span>
									<TextField.Root size="1" type="number" className="fsb-input" value={specDraft.length} onChange={(e) => updateSpec("length", Math.max(0, Number(e.target.value) || 0))} disabled={!editMode} style={{ width: 72 }} />
									<span className="fsb-field__label">宽</span>
									<TextField.Root size="1" type="number" className="fsb-input" value={specDraft.width} onChange={(e) => updateSpec("width", Math.max(0, Number(e.target.value) || 0))} disabled={!editMode} style={{ width: 72 }} />
								</div>
								<div className="fsb-row">
									<span className="fsb-field__label fsb-field__label--wide">辐能耗散</span>
									<TextField.Root size="1" type="number" className="fsb-input" value={specDraft.fluxDissipation ?? 0} onChange={(e) => updateSpec("fluxDissipation", Math.max(0, Number(e.target.value) || 0))} disabled={!editMode} style={{ width: 72 }} />
								</div>
							</div>
						</section>
					</div>
				)}

				{activeTab === "json" && (
					<div className="fsb-sections">
						<section className="fsb-section fsb-section--fill">
							<div className="fsb-section__head">
								JSON
								<span className="fsb-section__head-spacer" />
								<span className="fsb-title-row__meta">{jsonText.length} 字符</span>
							</div>
							<TextArea
								size="1"
								value={jsonText}
								onChange={(e) => { setJsonText(e.target.value); setJsonError(null); }}
								disabled={!editMode}
								style={{
									flex: 1,
									minHeight: 160,
									width: "100%",
									resize: "vertical",
									fontFamily: '"Fira Code", monospace',
									fontSize: 11,
								}}
							/>
							{jsonError && <span className="fsb-hint fsb-danger">{jsonError}</span>}
						</section>
					</div>
				)}
			</div>

			{/* 底栏：保存 / 应用始终可达 */}
			<div className="fsb-footer">
				{jsonFixable ? (
					<Button size="1" variant="solid" color="green" onClick={handleJsonSave} style={{ flex: 1 }}>
						<Save size={12} /> 应用 JSON
					</Button>
				) : (
					<Button size="1" variant="solid" color="green" onClick={handleSave} disabled={!editMode} style={{ flex: 1 }}>
						<Save size={12} /> 保存
					</Button>
				)}
				<Button size="1" variant="soft" color="gray" onClick={handleReset}>
					<RotateCcw size={12} /> 重置
				</Button>
			</div>

			{/* 编辑模式下的快捷操作：危险项需确认 */}
			{editMode && (
				<div className="fsb-row">
					<Button size="1" variant="soft" color="green" onClick={handleQuickHeal} style={{ flex: 1 }}>修复</Button>
					<Button size="1" variant="soft" color="orange" onClick={() => handleQuickDamage(100)} style={{ flex: 1 }}>-100 伤害</Button>
					<Button size="1" variant="soft" color="red" onClick={handleDelete} style={{ flexShrink: 0 }}>
						<Trash2 size={12} />
					</Button>
				</div>
			)}
		</div>
	);
};

export default RealityEditSidebarPanel;