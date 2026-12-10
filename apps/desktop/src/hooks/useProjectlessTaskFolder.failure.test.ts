import { expect, mock, test } from "bun:test";

class TauriUnavailableError extends Error {}

const failure = new Error("could not create Documents/Ryu/Projects");
const reported: { area?: string; error: unknown }[] = [];

mock.module("@/src/lib/tauri-ready.ts", () => ({
	invokeWhenReady: () => Promise.reject(failure),
	TauriUnavailableError,
}));
mock.module("@/src/lib/crash.ts", () => ({
	reportError: (error: unknown, context?: { tags?: { area?: string } }) => {
		reported.push({ area: context?.tags?.area, error });
		return null;
	},
}));
mock.module("@/src/lib/settings-registry.ts", () => ({
	registerSetting: () => undefined,
}));

const { initializeProjectlessTaskFolder } = await import(
	"./useProjectlessTaskFolder.ts"
);

test("a failed default-folder command inside Tauri is reported, not hidden", async () => {
	expect(await initializeProjectlessTaskFolder()).toBeNull();
	expect(reported).toEqual([
		{ area: "projectless-task-folder", error: failure },
	]);
});
