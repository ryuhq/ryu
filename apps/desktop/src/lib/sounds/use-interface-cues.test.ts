import { beforeEach, describe, expect, it } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

const { setSoundPrefs, setSoundVolume } = await import(
	"./sound-preferences.ts"
);
const { applyInterfaceCuePrefs } = await import("./use-interface-cues.ts");

function recorder() {
	const calls: [string, boolean | number][] = [];
	return {
		calls,
		setEnabled: (value: boolean) => calls.push(["enabled", value]),
		setVolume: (value: number) => calls.push(["volume", value]),
	};
}

beforeEach(() => {
	localStorage.clear();
});

describe("interface cues follow the Sounds settings", () => {
	it("passes the master switch and volume to Cuelume", () => {
		setSoundPrefs({ enabled: false });
		setSoundVolume(0.3);
		const engine = recorder();
		applyInterfaceCuePrefs(engine);
		expect(engine.calls).toEqual([
			["enabled", false],
			["volume", 0.3],
		]);
	});

	it("turns back on when the switch does", () => {
		setSoundPrefs({ enabled: false });
		setSoundPrefs({ enabled: true });
		const engine = recorder();
		applyInterfaceCuePrefs(engine);
		expect(engine.calls[0]).toEqual(["enabled", true]);
	});
});
