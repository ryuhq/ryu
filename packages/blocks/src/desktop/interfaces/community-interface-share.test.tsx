import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useCopiedShare } from "./community-interface-share.ts";
import type { CommunityPost } from "./community-model.ts";

const registeredDom = globalThis.document === undefined;
if (registeredDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
afterAll(async () => {
	if (registeredDom) {
		await GlobalRegistrator.unregister();
	}
});

const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
afterEach(() => {
	if (realClipboard) {
		Object.defineProperty(navigator, "clipboard", realClipboard);
	} else {
		Reflect.deleteProperty(navigator, "clipboard");
	}
});

function stubClipboard(writeText: (text: string) => Promise<void>) {
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: { writeText },
	});
}

const POST = {
	community: { handle: "Docs", name: "Docs", prefix: "r/" },
	thread: { id: "thread-1", title: "Release notes" },
} as unknown as CommunityPost;

let latest: ReturnType<typeof useCopiedShare> | null = null;
function Probe() {
	latest = useCopiedShare();
	return null;
}

async function mountProbe() {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => root.render(<Probe />));
	return async () => {
		await act(async () => root.unmount());
		container.remove();
	};
}

describe("useCopiedShare", () => {
	test("flags the post as copied once the clipboard write succeeds", async () => {
		const written: string[] = [];
		stubClipboard(async (text) => {
			written.push(text);
		});
		const dispose = await mountProbe();
		await act(async () => latest?.share(POST));
		expect(written).toHaveLength(1);
		expect(latest?.copiedId).toBe("thread-1");
		await dispose();
	});

	test("does not claim a copy when the clipboard refuses the write", async () => {
		stubClipboard(() => Promise.reject(new Error("denied")));
		const dispose = await mountProbe();
		await act(async () => latest?.share(POST));
		expect(latest?.copiedId).toBeNull();
		await dispose();
	});
});
