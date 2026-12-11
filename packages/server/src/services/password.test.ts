import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password.js";

describe("口令哈希", () => {
	it("同一密码每次加盐不同，但都能校验通过", async () => {
		const a = await hashPassword("correct horse");
		const b = await hashPassword("correct horse");
		expect(a).not.toBe(b);
		expect(a.startsWith("scrypt$")).toBe(true);
		await expect(verifyPassword("correct horse", a)).resolves.toBe(true);
		await expect(verifyPassword("correct horse", b)).resolves.toBe(true);
	});

	it("错误密码与损坏的哈希都拒绝", async () => {
		const stored = await hashPassword("secret-pass");
		await expect(verifyPassword("secret-pas", stored)).resolves.toBe(false);
		await expect(verifyPassword("secret-pass", "md5$00$00")).resolves.toBe(false);
		await expect(verifyPassword("secret-pass", "scrypt$zz$zz")).resolves.toBe(false);
	});
});
