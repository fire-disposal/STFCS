import { describe, expect, it, vi } from "vitest";
import type { CombatToken, GameRoomState, WsPayload } from "@vt/data";
import { GamePhase } from "@vt/data";
import type { EngineContext } from "../context.js";
import { applyCombat, applyDeviation } from "../modules/combat.js";
import { applyMove, applyAdvancePhase } from "../modules/movement.js";
import { applyEndTurn, applyVent } from "./turnEnd.js";
import { calculateShipWeaponTargets } from "./targeting.js";
import { processTurnEndSettlement } from "../flow/TurnFlowController.js";
import { assertGameActionAllowed } from "../../../server/socketio/handlers/game.js";
import { assertTokenEditAllowed } from "../../../server/socketio/handlers/edit.js";
import type { RpcContext } from "../../../server/socketio/RpcServer.js";

function makeToken(id: string, overrides: Partial<CombatToken["runtime"]> = {}): CombatToken {
	return {
		$id: id,
		spec: {
			maxHitPoints: 100,
			armorMaxPerQuadrant: 100,
			armorMinReduction: 0.1,
			armorMaxReduction: 0.85,
			fluxCapacity: 100,
			fluxDissipation: 5,
			maxSpeed: 100,
			maxTurnRate: 90,
			mounts: [
				{
					id: "main",
					arc: 360,
					size: "SMALL",
					weapon: {
						$id: "w-main",
						spec: { damageType: "ENERGY", size: "SMALL", damage: 10, range: 500, fluxCostPerShot: 5, cooldown: 0 },
					},
				},
				{
					id: "aux",
					arc: 360,
					size: "SMALL",
					weapon: {
						$id: "w-aux",
						spec: { damageType: "ENERGY", size: "SMALL", damage: 10, range: 500, fluxCostPerShot: 5, cooldown: 0 },
					},
				},
			],
		},
		runtime: {
			position: { x: 0, y: 0 },
			heading: 0,
			hull: 100,
			armor: [100, 100, 100, 100, 100, 100],
			fluxSoft: 0,
			fluxHard: 0,
			overloaded: false,
			destroyed: false,
			hasFired: false,
			venting: false,
			weapons: [
				{ mountId: "main", state: "READY" },
				{ mountId: "aux", state: "READY" },
			],
			actionSequence: 0,
			...overrides,
		},
		metadata: { name: id },
	} as CombatToken;
}

function combat(ctx: { attacker: CombatToken; target: CombatToken; payload: Record<string, unknown> }): EngineContext {
	return {
		state: { tokens: { [ctx.attacker.$id]: ctx.attacker, [ctx.target.$id]: ctx.target } },
		ship: ctx.attacker,
		payload: ctx.payload,
	} as unknown as EngineContext;
}

function allocation(mountId: string, targetId: string, shots = 1) {
	return [{ mountId, targets: [{ targetId, shotCount: shots }] }];
}

describe("fire opportunity", () => {
	it("spends the ship's fire chance on the first attack and refuses weapon state to dodge it", () => {
		const attacker = makeToken("attacker");
		const target = makeToken("target");
		target.runtime.position = { x: 100, y: 0 };
		const random = vi.spyOn(Math, "random").mockReturnValue(0);
		try {
			const first = applyCombat(combat({ attacker, target, payload: { allocations: allocation("main", "target") } }));
			expect(first.error).toBeUndefined();
			const selfUpdate = first.runtimeUpdates.find((u) => u.tokenId === "attacker");
			expect(selfUpdate?.updates.hasFired).toBe(true);

			// 引擎结果应用到状态后（服务端通过 updateTokenRuntime 合并）
			const fired = makeToken("attacker", selfUpdate?.updates as CombatToken["runtime"]);

			const second = applyCombat(combat({ attacker: fired, target, payload: { allocations: allocation("aux", "target") } }));
			expect(second.error?.code).toBe("ATTACK_INVALID");
			expect(second.runtimeUpdates).toHaveLength(0);
		} finally {
			random.mockRestore();
		}
	});

	it("charges flux per allocated shot (three shots cost three times the per-shot flux)", () => {
		const attacker = makeToken("attacker");
		const target = makeToken("target");
		target.runtime.position = { x: 100, y: 0 };
		target.spec.maxHitPoints = 10_000;
		target.runtime.hull = 10_000;
		const mainSpec = attacker.spec.mounts?.at(0)?.weapon?.spec;
		if (!mainSpec) throw new Error("test fixture missing weapon");
		mainSpec.burstCount = 3;
		mainSpec.allowsMultipleTargets = true;

		const random = vi.spyOn(Math, "random").mockReturnValue(0);
		try {
			const result = applyCombat(combat({
				attacker,
				target,
				payload: {
					allocations: [
						{ mountId: "main", targets: [{ targetId: "target", shotCount: 3 }] },
					],
				},
			}));
			expect(result.error).toBeUndefined();
			const selfUpdate = result.runtimeUpdates.find((u) => u.tokenId === "attacker");
			// 3 发 × 5
			expect(selfUpdate?.updates.fluxSoft).toBe(15);
			expect(selfUpdate?.updates.hasFired).toBe(true);
		} finally {
			random.mockRestore();
		}
	});

	it("resolves multi-shot fire on one target against accumulated state instead of overwriting with pre-shot state", () => {
		const attacker = makeToken("attacker");
		const target = makeToken("target", { hull: 100, armor: [100, 100, 100, 100, 100, 100] });
		target.runtime.position = { x: 100, y: 0 };
		target.spec.armorMinReduction = 0;
		const mainSpec = attacker.spec.mounts?.at(0)?.weapon?.spec;
		if (!mainSpec) throw new Error("test fixture missing weapon");
		mainSpec.burstCount = 3;
		mainSpec.damage = 50;
		mainSpec.fluxCostPerShot = 0;

		const random = vi.spyOn(Math, "random").mockReturnValue(0);
		try {
			const result = applyCombat(combat({
				attacker,
				target,
				payload: { allocations: [{ mountId: "main", targets: [{ targetId: "target", shotCount: 3 }] }] },
			}));
			expect(result.error).toBeUndefined();
			const targetUpdates = result.runtimeUpdates.filter((u) => u.tokenId === "target");
			// 一次合并更新：第一发 50、第二发 50、第三发打在已被打光的护甲上仍按剩余船体结算
			expect(targetUpdates).toHaveLength(1);
			const hull = targetUpdates[0]!.updates.hull as number;
			expect(hull).toBeLessThan(100);
			// 三发都真实结算：最终船体远低于单发结果（100 - 单发 ≈ 59）
			expect(hull).toBeLessThan(59);
			expect(result.events.filter((e) => e.type === "attack")).toHaveLength(3);
		} finally {
			random.mockRestore();
		}
	});

	it("settles successive mounts on the same target cumulatively and stops firing at a wreck", () => {
		const attacker = makeToken("attacker");
		const target = makeToken("target", { hull: 30 });
		target.runtime.position = { x: 100, y: 0 };
		target.runtime.armor = [0, 0, 0, 0, 0, 0];
		target.spec.armorMinReduction = 0;
		for (const mount of attacker.spec.mounts ?? []) {
			const spec = mount.weapon?.spec;
			if (spec) { spec.damage = 50; spec.fluxCostPerShot = 0; }
		}

		const random = vi.spyOn(Math, "random").mockReturnValue(0);
		try {
			const result = applyCombat(combat({
				attacker,
				target,
				payload: {
					allocations: [
						{ mountId: "main", targets: [{ targetId: "target", shotCount: 1 }] },
						{ mountId: "aux", targets: [{ targetId: "target", shotCount: 1 }] },
					],
				},
			}));
			expect(result.error).toBeUndefined();
			const targetUpdates = result.runtimeUpdates.filter((u) => u.tokenId === "target");
			expect(targetUpdates).toHaveLength(1);
			expect(targetUpdates[0]!.updates).toMatchObject({ destroyed: true, hull: 0 });
			// 第一炮（45 穿透伤害 > 30 船体）击毁后，第二炮不再对残骸结算
			expect(result.events.filter((e) => e.type === "attack")).toHaveLength(1);
			expect(result.events.filter((e) => e.type === "destroyed")).toHaveLength(1);
			// 两门炮都已开火，舰船开火机会已消耗
			const selfUpdate = result.runtimeUpdates.find((u) => u.tokenId === "attacker");
			expect(selfUpdate?.updates.hasFired).toBe(true);
		} finally {
			random.mockRestore();
		}
	});

	it("rejects shots outside the mount's arc or range even if the allocation asks for them", () => {
		const attacker = makeToken("attacker");
		attacker.spec.mounts = [{
			id: "front",
			arc: 60,
			facing: 0,
			size: "SMALL",
			weapon: { $id: "w-front", spec: { damageType: "ENERGY", size: "SMALL", damage: 10, range: 500, fluxCostPerShot: 0 } },
		}];
		attacker.runtime.weapons = [{ mountId: "front", state: "READY" }];
		const behind = makeToken("behind", { hull: 100 });
		behind.runtime.position = { x: 0, y: 100 }; // 船尾方向，射界 0°±30° 之外
		const farAway = makeToken("far", { hull: 100 });
		farAway.runtime.position = { x: 0, y: -900 };

		const random = vi.spyOn(Math, "random").mockReturnValue(0);
		try {
			const result = applyCombat(combat({
				attacker,
				target: behind,
				payload: {
					allocations: [
						{ mountId: "front", targets: [{ targetId: "behind", shotCount: 1 }] },
						{ mountId: "front", targets: [{ targetId: "far", shotCount: 1 }] },
					],
				},
			}));
			expect(result.events.filter((e) => e.type === "attack")).toHaveLength(0);
			expect(result.runtimeUpdates.filter((u) => u.tokenId !== "attacker")).toHaveLength(0);
			// 越界目标不产生任何伤害，但武器仍按提交开火进入 FIRED
			const selfUpdate = result.runtimeUpdates.find((u) => u.tokenId === "attacker");
			expect((selfUpdate?.updates.weapons as { state: string }[]).every((w) => w.state === "FIRED")).toBe(true);
		} finally {
			random.mockRestore();
		}
	});

	it("treats deviation as a shot that must be legal and spends the fire chance", () => {
		const attacker = makeToken("attacker");
		const target = makeToken("target");
		attacker.runtime.hasFired = true;
		const refused = applyDeviation(combat({ attacker, target, payload: { allocations: allocation("main", "target") } }));
		expect(refused.error?.code).toBe("ATTACK_INVALID");

		attacker.runtime.hasFired = false;
		attacker.runtime.weapons = [{ mountId: "main", state: "COOLDOWN", cooldownRemaining: 1 }];
		const cooling = applyDeviation(combat({ attacker, target, payload: { allocations: allocation("main", "target") } }));
		expect(cooling.error?.code).toBe("ATTACK_INVALID");

		attacker.runtime.weapons = [{ mountId: "main", state: "READY" }];
		const ok = applyDeviation(combat({ attacker, target, payload: { allocations: allocation("main", "target") } }));
		expect(ok.error).toBeUndefined();
		expect(ok.runtimeUpdates.find((u) => u.tokenId === "attacker")?.updates.hasFired).toBe(true);
	});

	it("restores fire opportunity at settlement and only then shows weapons as targeting again", () => {
		const attacker = makeToken("attacker", { hasFired: true, weapons: [{ mountId: "main", state: "FIRED" }] });
		const state = { tokens: { attacker }, initiativeOrder: ["f1"], factions: { f1: { id: "f1", name: "F1" } } } as unknown as GameRoomState;

		const before = calculateShipWeaponTargets(attacker, []);
		expect(before.canAttack).toBe(false);

		const settlement = processTurnEndSettlement(state);
		const updates = settlement.stateUpdates.get("attacker")!;
		expect(updates.hasFired).toBe(false);
		expect(updates.weapons).toEqual([{ mountId: "main", state: "READY", cooldownRemaining: 0 }]);

		attacker.runtime = { ...attacker.runtime, ...updates };
		expect(calculateShipWeaponTargets(attacker, []).canAttack).toBe(true);
	});
});

describe("destroyed ships cannot act", () => {
	const destroyed = () => makeToken("wreck", { destroyed: true });

	it("rejects movement, phase advance, vent, end turn and attacks", () => {
		const wreck = destroyed();
		const ctx = {
			state: { tokens: { wreck, enemy: makeToken("enemy") } },
			ship: wreck,
			payload: { tokenId: "wreck", forward: 10, strafe: 0, angle: 10, allocations: allocation("main", "enemy") },
		} as unknown as EngineContext;

		expect(applyMove(ctx).error?.code).toBe("INVALID_MOVE");
		expect(applyAdvancePhase(ctx).error?.code).toBe("INVALID_PHASE");
		expect(applyVent(ctx).error?.code).toBe("VENT_INVALID");
		expect(applyEndTurn(ctx).error?.code).toBe("TOKEN_DESTROYED");
		expect(applyCombat(ctx).error?.code).toBe("ATTACK_INVALID");
	});
});

describe("end turn", () => {
	it("finishes movement and clears venting without forging a fired state", () => {
		const ship = makeToken("ship", {
			venting: true,
			hasFired: false,
			movement: { currentPhase: "B", hasMoved: false, phaseAUsed: 10, turnAngleUsed: 5, phaseCUsed: 0 },
		});
		const result = applyEndTurn({ state: { tokens: { ship } }, ship, payload: { tokenId: "ship" } } as unknown as EngineContext);
		expect(result.error).toBeUndefined();
		const updates = result.runtimeUpdates[0]!.updates;
		expect(updates).not.toHaveProperty("hasFired");
		expect(updates.venting).toBe(false);
		expect(updates.movement).toMatchObject({ currentPhase: "DONE", hasMoved: true });
	});

	it("is idempotent for a ship that already finished its round", () => {
		const ship = makeToken("ship", {
			hasFired: true,
			movement: { currentPhase: "DONE", hasMoved: true, phaseAUsed: 20, turnAngleUsed: 0, phaseCUsed: 0 },
		});
		const result = applyEndTurn({ state: { tokens: { ship } }, ship, payload: { tokenId: "ship" } } as unknown as EngineContext);
		expect(result.runtimeUpdates[0]!.updates).toEqual({ venting: false });
	});
});

// ==================== handler guards ====================

interface FakeRoom {
	creatorId: string;
	getStateManager: () => { getState: () => GameRoomState };
	getCombatToken: (id: string) => CombatToken | undefined;
}

interface RoomOverrides {
	tokens?: Record<string, CombatToken>;
	phase?: GameRoomState["phase"];
	activeFaction?: string;
	battleResult?: { winnerFaction: string | null; turn: number };
}

function makeState(overrides: RoomOverrides = {}): GameRoomState {
	const state = {
		roomId: "room",
		ownerId: "host",
		phase: overrides.phase ?? GamePhase.FACTION_ACTION,
		activeFaction: overrides.activeFaction ?? "red",
		turnCount: 1,
		players: {
			host: { $id: "host", faction: "blue", connected: true, role: "HOST" },
			alice: { $id: "alice", faction: "red", connected: true, role: "PLAYER" },
		},
		tokens: overrides.tokens ?? {
			redShip: makeToken("redShip", { faction: "red", ownerId: "alice" }),
			blueShip: makeToken("blueShip", { faction: "blue", ownerId: "host" }),
			wreck: makeToken("wreck", { faction: "red", ownerId: "alice", destroyed: true }),
		},
		globalModifiers: {},
		logs: [],
		createdAt: 0,
	};
	// battleResult 是房主结案时写入的可选字段，测试里按需附加
	const mutable = { ...state, ...(overrides.battleResult ? { battleResult: overrides.battleResult } : {}) };
	// 状态管理器在真实运行中是可变草稿；测试里允许后续调整行动派系
	return mutable as GameRoomState;
}

function makeCtx(state: GameRoomState, playerId: string, creatorId = "host"): RpcContext {
	const room: FakeRoom = {
		creatorId,
		getStateManager: () => ({ getState: () => state }),
		getCombatToken: (id) => state.tokens[id],
	};
	return {
		playerId,
		room,
		requireRoom() {},
		requirePlayer() {},
		requireTokenControl(tokenId: string) {
			const token = state.tokens[tokenId];
			if (!token) throw Object.assign(new Error("舰船不存在"), { code: "TOKEN_NOT_FOUND" });
			if (room.creatorId === playerId) return;
			if (token.runtime?.ownerId !== playerId) throw Object.assign(new Error("无权操作此舰船"), { code: "NO_TOKEN_CONTROL" });
		},
	} as unknown as RpcContext;
}

const action = (tokenId: string, name = "move") => ({ action: name, tokenId, forward: 1, strafe: 0 }) as WsPayload<"game:action">;

describe("game:action guard", () => {
	it("lets the active faction's owner act and rejects the other faction", () => {
		const state = makeState();
		expect(assertGameActionAllowed(action("redShip"), makeCtx(state, "alice"))).toBe("MOVE");
		expect(() => assertGameActionAllowed(action("blueShip"), makeCtx(state, "host"))).toThrow(/不是你的派系回合/);
	});

	it("does not let a player act through a ship they do not own, even in their own faction turn", () => {
		// blue 是当前行动派系，但 blueShip 属于房主
		const state = makeState({ activeFaction: "blue" });
		expect(() => assertGameActionAllowed(action("blueShip"), makeCtx(state, "alice"))).toThrow(/无权操作此舰船/);
	});

	it("lets the host take over any active-faction ship, but never an enemy-faction ship", () => {
		const tokens = () => ({
			redShip: makeToken("redShip", { faction: "red", ownerId: "alice" }),
			blueShip: makeToken("blueShip", { faction: "blue", ownerId: "host" }),
		});

		// red 回合：房主可代控 alice 的 redShip
		expect(assertGameActionAllowed(action("redShip"), makeCtx(makeState({ tokens: tokens() }), "host"))).toBe("MOVE");

		// red 回合：房主自己的 blueShip 属于敌方派系，同样不能提前行动
		expect(() => assertGameActionAllowed(action("blueShip"), makeCtx(makeState({ tokens: tokens() }), "host")))
			.toThrow(/不是你的派系回合/);

		// blue 回合：房主的 blueShip 可以行动，敌方 redShip 不能
		const blueTurn = makeState({ tokens: tokens(), activeFaction: "blue" });
		expect(assertGameActionAllowed(action("blueShip"), makeCtx(blueTurn, "host"))).toBe("MOVE");
		expect(() => assertGameActionAllowed(action("redShip"), makeCtx(blueTurn, "host"))).toThrow(/不是你的派系回合/);
	});

	it("rejects ships with no faction and states with no active faction", () => {
		const noFaction = makeState({ tokens: { ghost: makeToken("ghost", { ownerId: "alice" }) } });
		expect(() => assertGameActionAllowed(action("ghost"), makeCtx(noFaction, "alice"))).toThrow(/舰船缺少派系/);
		expect(() => assertGameActionAllowed(action("redShip"), makeCtx(makeState({ activeFaction: "" }), "alice"))).toThrow(/当前没有行动派系/);
	});

	it("rejects ships that are destroyed", () => {
		const state = makeState();
		expect(() => assertGameActionAllowed(action("wreck"), makeCtx(state, "alice"))).toThrow(/已摧毁/);
	});

	it("rejects actions outside the action phase", () => {
		const state = makeState({ phase: GamePhase.SETTLEMENT });
		expect(() => assertGameActionAllowed(action("redShip"), makeCtx(state, "alice"))).toThrow(/当前阶段不允许操作/);
	});
});

describe("edit:token guard", () => {
	const rename = (tokenId: string, displayName = "New") => ({ action: "rename", tokenId, displayName }) as WsPayload<"edit:token">;

	it("lets a player rename only their own ship with a displayName", () => {
		const state = makeState();
		expect(() => assertTokenEditAllowed(rename("redShip"), makeCtx(state, "alice"))).not.toThrow();
		expect(() => assertTokenEditAllowed(rename("blueShip"), makeCtx(state, "alice"))).toThrow(/无权操作此舰船/);
		expect(() => assertTokenEditAllowed(rename("redShip", ""), makeCtx(state, "alice"))).toThrow(/只有房主可以编辑/);
	});

	it("blocks players from every other edit action, including fired / destroyed / hull paths", () => {
		const state = makeState();
		const ctx = makeCtx(state, "alice");
		for (const p of [
			{ action: "modify", tokenId: "redShip", path: "runtime/hasFired", value: false },
			{ action: "modify", tokenId: "redShip", path: "runtime/destroyed", value: false },
			{ action: "modify", tokenId: "redShip", path: "runtime/hull", value: 999 },
			{ action: "restore", tokenId: "redShip" },
			{ action: "reset", tokenId: "redShip" },
			{ action: "remove", tokenId: "redShip" },
			{ action: "damage", tokenId: "redShip", amount: 50 },
		] as WsPayload<"edit:token">[]) {
			expect(() => assertTokenEditAllowed(p, ctx)).toThrow(/只有房主可以编辑舰船/);
		}
	});

	it("lets the host edit freely but refuses everyone once the battle is sealed", () => {
		const state = makeState();
		expect(() => assertTokenEditAllowed({ action: "modify", tokenId: "redShip", path: "runtime/hull", value: 1 }, makeCtx(state, "host"))).not.toThrow();

		const sealed = makeState({ battleResult: { winnerFaction: null, turn: 3 } });
		expect(() => assertTokenEditAllowed({ action: "modify", tokenId: "redShip", path: "runtime/hull", value: 1 }, makeCtx(sealed, "host"))).toThrow(/推演已结束/);
		expect(() => assertTokenEditAllowed(rename("redShip"), makeCtx(sealed, "alice"))).toThrow(/推演已结束/);
	});
});
