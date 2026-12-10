import { afterEach, expect, test } from "bun:test";
import {
	loadAgentBannerPrefs,
	saveAgentBannerPrefs,
} from "./agent-banner-dialog-prefs.ts";

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function installStorage(setItem: Storage["setItem"]): Map<string, string> {
	const values = new Map<string, string>();
	const storage = {
		getItem: (key: string) => values.get(key) ?? null,
		setItem,
		removeItem: (key: string) => values.delete(key),
		clear: () => values.clear(),
		key: (index: number) => [...values.keys()][index] ?? null,
		get length() {
			return values.size;
		},
	} satisfies Storage;
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: storage,
		writable: true,
	});
	return values;
}

afterEach(() => {
	if (original) {
		Object.defineProperty(globalThis, "localStorage", original);
	} else {
		Reflect.deleteProperty(globalThis, "localStorage");
	}
});

test("a refused banner write throws so the editor can show its save error", () => {
	installStorage(() => {
		throw new DOMException("quota", "QuotaExceededError");
	});
	expect(() => saveAgentBannerPrefs("Ada", { direction: "left" })).toThrow(
		"quota"
	);
});

test("an accepted banner write reads back", () => {
	const values = installStorage((key, value) => {
		values.set(key, value);
	});
	saveAgentBannerPrefs("Ada", { direction: "right" });
	expect(loadAgentBannerPrefs("Ada")).toEqual({ direction: "right" });
});
