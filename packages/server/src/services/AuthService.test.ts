import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuthService } from "./AuthService.js";
import { PlayerInfoService } from "./PlayerInfoService.js";

let dir: string;
let players: PlayerInfoService;
let auth: AuthService;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "stfcs-auth-"));
	players = new PlayerInfoService(dir);
	auth = new AuthService(players, { createAccount: async () => undefined });
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("可选密码登录", () => {
	it("未设密码的账号只凭代号登录，并可随时补设密码", async () => {
		const first = await auth.login("alice");
		expect(first).toMatchObject({ created: true, hasPassword: false });
		const second = await auth.login("alice");
		expect(second).toMatchObject({ created: false, hasPassword: false });

		const set = await auth.login("alice", "hunter2!");
		expect(set.hasPassword).toBe(true);

		await expect(auth.login("alice")).rejects.toMatchObject({ code: "PASSWORD_REQUIRED" });
		await expect(auth.login("alice", "wrong-pass")).rejects.toMatchObject({ code: "PASSWORD_MISMATCH" });
		await expect(auth.login("alice", "hunter2!")).resolves.toMatchObject({ playerId: first.playerId });
	});

	it("新账号首次带密码创建时直接写入密码", async () => {
		const result = await auth.login("bob", "initial-pass");
		expect(result).toMatchObject({ created: true, hasPassword: true });
		await expect(auth.login("bob", "initial-pass")).resolves.toMatchObject({ created: false });
	});

	it("连续输错会锁定，正确密码也会先被拒绝", async () => {
		await auth.login("carol", "right-pass");
		for (let i = 0; i < 5; i++) {
			await expect(auth.login("carol", "bad-pass")).rejects.toMatchObject({ code: "PASSWORD_MISMATCH" });
		}
		await expect(auth.login("carol", "right-pass")).rejects.toMatchObject({ code: "RATE_LIMITED" });
	});

	it("修改密码需要当前密码，移除后恢复免密登录", async () => {
		const { playerId } = await auth.login("dave");
		await auth.login("dave", "first-pass");

		await expect(auth.changePassword(playerId, undefined, "second-pass")).rejects.toMatchObject({ code: "PASSWORD_REQUIRED" });
		await expect(auth.changePassword(playerId, "wrong-pass", "second-pass")).rejects.toMatchObject({ code: "PASSWORD_MISMATCH" });
		await expect(auth.changePassword(playerId, "first-pass", "second-pass")).resolves.toEqual({ hasPassword: true });

		await expect(auth.login("dave", "first-pass")).rejects.toMatchObject({ code: "PASSWORD_MISMATCH" });
		await expect(auth.login("dave", "second-pass")).resolves.toMatchObject({ playerId });

		await expect(auth.changePassword(playerId, "second-pass", "")).resolves.toEqual({ hasPassword: false });
		await expect(auth.login("dave")).resolves.toMatchObject({ playerId });
	});

	it("拒绝进入文件名的代号与过短密码", async () => {
		await expect(auth.login("../escape")).rejects.toMatchObject({ code: "INVALID_USERNAME" });
		await expect(auth.login("eve", "12345")).rejects.toMatchObject({ code: "PASSWORD_POLICY" });
	});
});
