import { describe, expect, test } from "bun:test";
import { Message01Icon, Package01Icon } from "@hugeicons/core-free-icons";
import { pathIcon } from "./tab-glyph.tsx";

describe("pathIcon for app pages", () => {
	test("an app page takes the Apps glyph, not the chat bubble", () => {
		expect(pathIcon("/plugin/app__calendar-companion")).toBe(Package01Icon);
		expect(pathIcon("/plugin/@scope/app")).toBe(Package01Icon);
	});

	test("chat keeps the chat glyph and unknown pages keep the fallback", () => {
		expect(pathIcon("/no-such-page")).toBe(Message01Icon);
	});
});
