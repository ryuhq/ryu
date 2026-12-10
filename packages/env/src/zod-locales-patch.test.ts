import { expect, test } from "bun:test";
import { z } from "zod";

// `patches/zod@<version>.patch` removes `export * as locales` from the classic
// zod entry. Turbopack does not tree-shake that namespace off `import { z }`, so
// without the patch every page's zod chunk carries all of zod's locale error
// tables (about 198 KB raw) that no Ryu code reads. These tests fail when a zod
// upgrade drops the patch, and they hold the two things the patch must keep.

test("the zod namespace no longer carries every locale table", () => {
	expect("locales" in z).toBe(false);
});

test("English stays the default error locale", () => {
	const result = z.string().safeParse(1);
	expect(result.success).toBe(false);
	expect(result.error?.issues[0]?.message).toContain("expected string");
});

test("zod/locales stays importable for code that needs a locale", async () => {
	const locales = await import("zod/locales");
	expect(typeof locales.fr).toBe("function");
});
