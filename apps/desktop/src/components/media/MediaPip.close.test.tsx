import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// The PiP window mounts no toaster, so the crash report is what records a close
// that failed.
const reports: { error: unknown; tags?: Record<string, string> }[] = [];
const realCrash = await import("@/src/lib/crash.ts");
mock.module("@/src/lib/crash.ts", () => ({
	...realCrash,
	reportError: (
		error: unknown,
		context?: { tags?: Record<string, string> }
	) => {
		reports.push({ error, tags: context?.tags });
		return null;
	},
}));
const realTauri = await import("@/src/lib/tauri-ready.ts");
const closeFailure = new Error("window close refused");
mock.module("@/src/lib/tauri-ready.ts", () => ({
	...realTauri,
	invokeWhenReady: async (command: string) => {
		if (command === "close_media_pip") {
			throw closeFailure;
		}
		return null;
	},
}));

const { MediaPipWindow } = await import("./MediaPip.tsx");

test("a PiP window that refuses to close is reported, not dropped", async () => {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	await act(() => {
		root.render(<MediaPipWindow />);
	});
	const close = host.querySelector<HTMLButtonElement>(
		'button[aria-label="Close picture in picture"]'
	);
	if (!close) {
		throw new Error("The PiP window rendered no close button");
	}
	await act(async () => {
		close.click();
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(reports).toEqual([
		{ error: closeFailure, tags: { area: "media-pip" } },
	]);
	await act(() => root.unmount());
	host.remove();
});
