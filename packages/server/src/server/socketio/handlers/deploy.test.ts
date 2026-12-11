import { describe, expect, it } from "vitest";
import { presetShips, presetWeapons } from "@vt/data";
import type { CombatToken, InventoryToken, RoomPlayerState } from "@vt/data";
import { calculateShipWeaponTargets } from "../../../core/engine/rules/targeting.js";
import { MutativeStateManager } from "../../../core/state/MutativeStateManager.js";
import { deployHandlers } from "./deploy.js";
import { editHandlers } from "./edit.js";
import type { RpcContext } from "../RpcServer.js";

const ALPHA = "#001";
const BETA = "#002";

function makeContext(roomId: string, state: MutativeStateManager, playerId = ALPHA) {
	// 每次从 state 现取，状态替换（Mutative 生成新对象）后仍能读到最新 token
	const room = {
		getCombatTokens: () => Object.values(state.getState().tokens),
		getCombatToken: (id: string) => state.getToken(id),
		getStateManager: () => state,
		creatorId: playerId,
	};
	const ctx = {
		socket: {},
		io: {},
		playerId,
		playerName: `player${playerId}`,
		roomId,
		role: "HOST",
		room,
		roomManager: {},
		state,
		data: {},
		requireRoom() {},
		requireAuth() {},
		requireHost() {},
		requirePlayer() {},
		requireTokenControl(tokenId: string) {
			if (!state.getToken(tokenId)) throw Object.assign(new Error("舰船不存在"), { code: "TOKEN_NOT_FOUND" });
		},
		broadcast() {},
		broadcastTo() {},
		editLogContext(reason?: string) {
			const c: { playerId: string; playerName: string; reason?: string } = { playerId, playerName: `player${playerId}` };
			if (reason !== undefined) c.reason = reason;
			return c;
		},
	} as unknown as RpcContext;
	return ctx;
}

function makeState(): MutativeStateManager {
	const state = new MutativeStateManager("room_test");
	const player = (faction: string): RoomPlayerState => ({
		sessionId: "s", nickname: "n", role: "PLAYER", faction, isReady: false, connected: true,
	});
	state.addPlayer(ALPHA, player("preset:faction:player-alliance"));
	state.addPlayer(BETA, player("preset:faction:fate-grip"));
	return state;
}

async function deploy(ctx: RpcContext, preset: InventoryToken, position = { x: 0, y: 0 }) {
	return await deployHandlers.token({ preset, position, heading: 0 }, ctx) as { tokenId: string; displayName: string };
}

/** 合法载荷：把挂载点上的武器全部摘掉（显式脱装/运输舰） */
function withoutWeapons(ship: InventoryToken): InventoryToken {
	return {
		...ship,
		spec: { ...ship.spec, mounts: (ship.spec.mounts ?? []).map(m => ({ ...m, weapon: undefined })) },
	};
}

describe("deploy:token 初始化", () => {
	it("从内置预设部署出的舰船带满船体/护甲/护盾/就绪武器，且两方都能对其开火", async () => {
		const state = makeState();
		const ctx = makeContext("room_test", state);

		const attacker = await deploy(ctx, presetShips[0] as InventoryToken, { x: 0, y: 0 });
		const betaCtx = makeContext("room_test", state, BETA);
		expect(state.getPlayer(BETA)?.faction).toBe("preset:faction:fate-grip");
		const defender = await deploy(betaCtx, presetShips[0] as InventoryToken, { x: 300, y: 0 });

		const ship = state.getToken(attacker.tokenId) as CombatToken;
		expect(ship.runtime.hull).toBe(ship.spec.maxHitPoints);
		expect(ship.runtime.armor).toEqual([80, 80, 80, 80, 80, 80]);
		expect(ship.runtime.shield).toEqual({ active: false, direction: 0 });
		expect(ship.runtime.weapons?.length).toBeGreaterThan(0);
		expect(ship.runtime.weapons?.every(w => w.state === "READY")).toBe(true);
		expect(ship.runtime.faction).toBe("preset:faction:player-alliance");
		expect(ship.metadata.owner).toBe(ALPHA);

		const other = state.getToken(defender.tokenId) as CombatToken;
		expect(other.runtime.faction).toBe("preset:faction:fate-grip");

		const targeting = calculateShipWeaponTargets(ship, [other]);
		expect(targeting.canAttack).toBe(true);
		expect(targeting.weapons.some(w => w.validTargets.some(t => t.targetId === defender.tokenId))).toBe(true);

		const reverse = calculateShipWeaponTargets(other, [ship]);
		expect(reverse.weapons.some(w => w.validTargets.some(t => t.targetId === attacker.tokenId))).toBe(true);
	});

	it("空挂载/显式脱装/运输舰按原样部署，不凭空配武器", async () => {
		const state = makeState();
		const ctx = makeContext("room_test", state);

		const bare: InventoryToken = {
			$id: "ship_bare",
			metadata: { name: "运输舰" },
			spec: { ...(presetShips[0] as InventoryToken).spec, mounts: undefined, shield: undefined },
		};
		const { tokenId } = await deploy(ctx, bare);

		const ship = state.getToken(tokenId) as CombatToken;
		expect(ship.spec.mounts).toBeUndefined();
		expect(ship.runtime.weapons).toEqual([]);
		const targeting = calculateShipWeaponTargets(ship, []);
		expect(targeting.weapons).toEqual([]);
	});

	it("显式脱装的条目原样部署，不凭空配武器", async () => {
		const state = makeState();
		const ctx = makeContext("room_test", state);
		const stripped = withoutWeapons({ ...(presetShips[0] as InventoryToken), $id: "ship_stripped" });

		const { tokenId } = await deploy(ctx, stripped);
		const ship = state.getToken(tokenId) as CombatToken;

		expect(ship.spec.mounts?.every(m => !m.weapon)).toBe(true);
		expect(ship.runtime.weapons).toEqual([]);
		expect(ship.runtime.hull).toBe(ship.spec.maxHitPoints);
		expect(ship.runtime.shield).toEqual({ active: false, direction: 0 });
	});

	it("正常装配的条目按载荷武器部署，每把武器就绪", async () => {
		const state = makeState();
		const ctx = makeContext("room_test", state);

		const { tokenId } = await deploy(ctx, presetShips[1] as InventoryToken);
		const ship = state.getToken(tokenId) as CombatToken;
		const armedMounts = (ship.spec.mounts ?? []).filter(m => !!m.weapon);

		expect(armedMounts.length).toBeGreaterThan(0);
		expect(ship.runtime.weapons?.map(w => w.mountId)).toEqual(armedMounts.map(m => m.id));
		expect(ship.runtime.weapons?.every(w => w.state === "READY")).toBe(true);
	});

	it("推演已结案时拒绝部署", async () => {
		const state = makeState();
		state.mutate(draft => { draft.battleResult = { winnerFaction: null, turn: 3 }; });
		const ctx = makeContext("room_test", state);

		await expect(deploy(ctx, presetShips[0] as InventoryToken)).rejects.toMatchObject({
			code: "INVALID_PHASE",
			message: "推演已结束",
		});
	});
});

describe("edit:token reset", () => {
	it("重置后保留派系/归属/名称/护盾朝向，并清空移动与开火状态", async () => {
		const state = makeState();
		// 默认 ctx 为房主，部署的舰船归属 ALPHA
		const { tokenId } = await deploy(makeContext("room_test", state), presetShips[0] as InventoryToken, { x: 120, y: -40 });
		const resetCtx = makeContext("room_test", state, BETA);

		state.updateTokenRuntime(tokenId, {
			heading: 135,
			hull: 10,
			fluxSoft: 30,
			fluxHard: 12,
			overloaded: true,
			hasFired: true,
			shield: { active: true, direction: 90 },
			weapons: [{ mountId: "mount-front-main", state: "FIRED" as const }],
			movement: { currentPhase: "C" as const, hasMoved: true, phaseAUsed: 100 },
		});

		await editHandlers.token({ action: "reset", tokenId }, resetCtx);

		const ship = state.getToken(tokenId) as CombatToken;
		expect(ship.runtime.faction).toBe("preset:faction:player-alliance");
		expect(ship.runtime.ownerId).toBe(ALPHA);
		expect(resetCtx.playerId).toBe("#002");
		expect(ship.runtime.displayName).toBe("疾风级突击护卫舰 1");
		expect(ship.runtime.shield).toEqual({ active: true, direction: 90 });
		expect(ship.runtime.heading).toBe(0);
		expect(ship.runtime.position).toEqual({ x: 120, y: -40 });
		expect(ship.runtime.hull).toBe(ship.spec.maxHitPoints);
		expect(ship.runtime.armor).toEqual([80, 80, 80, 80, 80, 80]);
		expect(ship.runtime.fluxSoft).toBe(0);
		expect(ship.runtime.fluxHard).toBe(0);
		expect(ship.runtime.hasFired).toBe(false);
		expect(ship.runtime.weapons?.every(w => w.state === "READY" && !w.cooldownRemaining)).toBe(true);
		expect(ship.runtime.weapons?.length).toBeGreaterThan(0);
	});
});
