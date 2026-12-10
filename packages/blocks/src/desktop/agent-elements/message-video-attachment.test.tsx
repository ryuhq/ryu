import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";

// An attached video keeps both edges inside the 360px an image gets: a
// landscape clip is 360px wide, a portrait clip narrows instead of growing
// tall.
const ownsDom = !GlobalRegistrator.isRegistered;
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MessageVideoAttachment } = await import(
	"./message-video-attachment.tsx"
);

const roots: Root[] = [];
afterEach(() => {
	act(() => {
		for (const root of roots.splice(0)) {
			root.unmount();
		}
	});
	document.body.replaceChildren();
});
afterAll(async () => {
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

function mount(): HTMLElement {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	roots.push(root);
	act(() => {
		root.render(
			<MessageVideoAttachment
				filename="stage-spin.mp4"
				url="https://example.com/stage-spin.mp4"
			/>
		);
	});
	return host;
}

function reportSize(host: HTMLElement, width: number, height: number): void {
	const video = host.querySelector("video");
	if (!video) {
		throw new Error("no video element");
	}
	Object.defineProperty(video, "videoWidth", {
		configurable: true,
		value: width,
	});
	Object.defineProperty(video, "videoHeight", {
		configurable: true,
		value: height,
	});
	act(() => {
		video.dispatchEvent(new Event("loadedmetadata"));
	});
}

function frameStyle(host: HTMLElement): string {
	return (
		host
			.querySelector('[data-testid="message-video-attachment"]')
			?.getAttribute("style") ?? ""
	);
}

describe("MessageVideoAttachment", () => {
	test("the player carries the file name and starts at the image width", () => {
		const host = mount();
		expect(frameStyle(host)).toContain("360px");
		expect(
			host
				.querySelector('[data-slot="video-player-start"]')
				?.getAttribute("aria-label")
		).toContain("stage-spin.mp4");
	});

	test("a landscape clip keeps the full width", () => {
		const host = mount();
		reportSize(host, 1920, 1080);
		expect(frameStyle(host)).toContain("360px");
	});

	test("a portrait clip narrows so its height stays within 360px", () => {
		const host = mount();
		reportSize(host, 600, 1200);
		expect(frameStyle(host)).toContain("180px");
	});
});
