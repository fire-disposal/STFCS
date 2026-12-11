/**
 * 认证：账号可无密码，也可设置密码。
 *
 * - 无密码账号：只凭代号登录。
 * - 有密码账号：必须提供匹配密码，连续失败会短暂锁定。
 * - 无密码账号首次带密码登录即设置密码。
 * - 登录后可通过 changePassword 修改或移除密码。
 */

import { ErrorCodes } from "@vt/data";
import { generateShortId } from "../server/utils/shortId.js";
import { hashPassword, isPasswordLengthValid, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, verifyPassword } from "./password.js";
import type { PlayerInfoService } from "./PlayerInfoService.js";

const MAX_FAILURES = 5;
const LOCKOUT_MS = 60_000;
const MAX_USERNAME_LENGTH = 32;

export interface LoginResult {
	playerId: string;
	playerName: string;
	created: boolean;
	hasPassword: boolean;
}

interface ProfileCreator {
	createAccount(playerId: string, playerName?: string): Promise<void>;
}

function fail(message: string, code: string): Error {
	return Object.assign(new Error(message), { code });
}

/** 新账号名会进文件名，禁掉路径与分隔字符；已有账号不受影响。 */
export function isCreatableUsername(name: string): boolean {
	if (name.length < 1 || name.length > MAX_USERNAME_LENGTH) return false;
	if (name.includes("..") || /[\/\\#]/.test(name)) return false;
	// eslint-disable-next-line no-control-regex
	return !/[\u0000-\u001f\u007f]/.test(name);
}

function assertPasswordPolicy(password: string): void {
	if (!isPasswordLengthValid(password)) {
		throw fail(`密码需要 ${MIN_PASSWORD_LENGTH} 到 ${MAX_PASSWORD_LENGTH} 位`, ErrorCodes.PASSWORD_POLICY);
	}
}

export class AuthService {
	private failures = new Map<string, { count: number; until: number }>();

	constructor(
		private readonly players: PlayerInfoService,
		private readonly profiles: ProfileCreator,
	) {}

	async login(playerName: string, password?: string): Promise<LoginResult> {
		const name = playerName.trim();
		if (!name) throw fail("需要指挥官代号", ErrorCodes.NAME_REQUIRED);

		const lock = this.failures.get(name);
		if (lock && lock.until > Date.now()) {
			throw fail("密码错误次数过多，请稍后再试", ErrorCodes.RATE_LIMITED);
		}

		let found = await this.players.findByUsername(name);
		let created = false;

		if (!found) {
			if (!isCreatableUsername(name)) {
				throw fail("代号含不可用字符或长度超过 32", ErrorCodes.INVALID_USERNAME);
			}
			if (password) assertPasswordPolicy(password);
			const playerId = generateShortId(await this.players.getAllPlayerIds());
			await this.players.create(name, playerId);
			found = await this.players.findByUsername(name);
			if (!found) throw fail("账号创建失败", ErrorCodes.UPDATE_FAILED);
			created = true;
		}

		const playerId = found.file.info.playerId;
		const stored = found.file.auth?.passwordHash;
		let hasPassword = Boolean(stored);

		if (stored) {
			if (!password) throw fail("该账号已设置密码", ErrorCodes.PASSWORD_REQUIRED);
			if (!(await verifyPassword(password, stored))) {
				this.recordFailure(name);
				throw fail("密码错误", ErrorCodes.PASSWORD_MISMATCH);
			}
			this.failures.delete(name);
		} else if (password) {
			// 无密码账号首次填写密码即设置
			assertPasswordPolicy(password);
			await this.players.setPassword(playerId, await hashPassword(password));
			hasPassword = true;
		}

		await this.players.updateInfo(playerId, { lastLogin: Date.now() });
		await this.profiles.createAccount(playerId, name);
		return { playerId, playerName: found.file.info.username || name, created, hasPassword };
	}

	async changePassword(playerId: string, currentPassword: string | undefined, newPassword: string): Promise<{ hasPassword: boolean }> {
		const found = await this.players.findByPlayerId(playerId);
		if (!found) throw fail("玩家不存在", ErrorCodes.PROFILE_NOT_FOUND);

		const stored = found.file.auth?.passwordHash;
		if (stored) {
			if (!currentPassword) throw fail("需要当前密码", ErrorCodes.PASSWORD_REQUIRED);
			if (!(await verifyPassword(currentPassword, stored))) {
				throw fail("当前密码错误", ErrorCodes.PASSWORD_MISMATCH);
			}
		}

		if (newPassword === "") {
			await this.players.setPassword(playerId, null);
			return { hasPassword: false };
		}

		assertPasswordPolicy(newPassword);
		await this.players.setPassword(playerId, await hashPassword(newPassword));
		return { hasPassword: true };
	}

	private recordFailure(name: string): void {
		const entry = this.failures.get(name) ?? { count: 0, until: 0 };
		entry.count += 1;
		if (entry.count >= MAX_FAILURES) {
			entry.count = 0;
			entry.until = Date.now() + LOCKOUT_MS;
		}
		this.failures.set(name, entry);
		if (this.failures.size > 1000) {
			const now = Date.now();
			for (const [key, value] of this.failures) {
				if (value.until <= now) this.failures.delete(key);
			}
		}
	}
}
