import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// An unplayed clip reads as a picture: one play button, no control bar. The
// bar arrives with the first play, and a clip the browser cannot play turns
// into a card with a download link instead of a black box.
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

const { VideoPlayer } = await import("./video-player.tsx");

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
	act(() => root?.unmount());
	host?.remove();
	root = null;
	host = null;
});

const SRC = "https://example.com/clips/launch-cut.mp4";

function mount(
	props: Partial<Parameters<typeof VideoPlayer>[0]> = {}
): HTMLElement {
	const element = document.createElement("div");
	document.body.append(element);
	host = element;
	const mounted = createRoot(element);
	root = mounted;
	act(() => {
		mounted.render(<VideoPlayer src={SRC} title="Launch cut" {...props} />);
	});
	return element;
}

function videoOf(element: HTMLElement): HTMLVideoElement {
	const video = element.querySelector("video");
	if (!video) {
		throw new Error("no video element");
	}
	return video;
}

const START = '[data-slot="video-player-start"]';
const CONTROLS = '[data-slot="video-player-controls"]';
const FALLBACK = '[data-slot="video-player-fallback"]';

describe("VideoPlayer", () => {
	test("an unplayed clip shows one named play button and no control bar", () => {
		const element = mount();
		expect(element.querySelector(START)?.getAttribute("aria-label")).toContain(
			"Launch cut"
		);
		expect(element.querySelector(CONTROLS)).toBeNull();
		// The first frame is asked for, so the still is never an empty box.
		expect(videoOf(element).src).toBe(`${SRC}#t=0.001`);
	});

	test("a poster is shown as it is, without the first-frame fragment", () => {
		const element = mount({ poster: "https://example.com/still.jpg" });
		expect(videoOf(element).src).toBe(SRC);
	});

	test("the start button plays the clip, and play brings the control bar", () => {
		const element = mount();
		const video = videoOf(element);
		let played = 0;
		video.play = () => {
			played += 1;
			return Promise.resolve();
		};
		const start = element.querySelector<HTMLButtonElement>(START);
		act(() => {
			start?.click();
		});
		expect(played).toBe(1);

		act(() => {
			video.dispatchEvent(new Event("play"));
		});
		expect(element.querySelector(START)).toBeNull();
		expect(element.querySelector(CONTROLS)).not.toBeNull();
	});

	test("the length joins the caption once the clip reports it", () => {
		const seen: HTMLVideoElement[] = [];
		const element = mount({ onLoadedMetadata: (video) => seen.push(video) });
		const video = videoOf(element);
		Object.defineProperty(video, "duration", {
			configurable: true,
			value: 21.4,
		});
		act(() => {
			video.dispatchEvent(new Event("loadedmetadata"));
		});
		expect(element.querySelector(START)?.textContent).toContain("0:21");
		expect(seen).toEqual([video]);
	});

	test("a clip that cannot play becomes a card with a download link", () => {
		const element = mount();
		const video = videoOf(element);
		Object.defineProperty(video, "error", {
			configurable: true,
			value: { code: 4 },
		});
		act(() => {
			video.dispatchEvent(new Event("error"));
		});
		expect(element.querySelector("video")).toBeNull();
		const link = element.querySelector(`${FALLBACK} a`);
		expect(link?.getAttribute("href")).toBe(SRC);
		expect(link?.hasAttribute("download")).toBe(true);
		expect(element.querySelector(FALLBACK)?.textContent).toContain(
			"Launch cut"
		);
	});

	test("an address that is not a safe media address never loads", () => {
		const element = mount({ src: "javascript:alert(1)" });
		expect(element.querySelector("video")).toBeNull();
		expect(element.querySelector(FALLBACK)).not.toBeNull();
		expect(element.querySelector("a")).toBeNull();
	});
});
