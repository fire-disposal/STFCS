/**
 * 玩家口令：scrypt + 随机盐，格式 scrypt$<saltHex>$<hashHex>。
 * 明文不落盘、不进日志；校验用 timingSafeEqual。
 */

import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;
const KEY_LENGTH = 64;

export const MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 128;

export async function hashPassword(password: string): Promise<string> {
	const salt = randomBytes(16);
	const key = await scrypt(password, salt, KEY_LENGTH);
	return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
	const [scheme, saltHex, keyHex] = stored.split("$");
	if (scheme !== "scrypt" || !saltHex || !keyHex) return false;
	const expected = Buffer.from(keyHex, "hex");
	if (expected.length === 0) return false;
	const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
	return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function isPasswordLengthValid(password: string): boolean {
	return password.length >= MIN_PASSWORD_LENGTH && password.length <= MAX_PASSWORD_LENGTH;
}
