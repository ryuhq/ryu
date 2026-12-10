import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// A linked YouTube, Vimeo or Loom video loads nothing from the provider's
// player until the reader presses play, and a build that refuses outside
// frames hands the link to the browser instead of showing an empty frame.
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

const { parseVideoLink } = await import("./video-link.ts");
const { VideoLinkEmbed } = await import("./video-link-embed.tsx");

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
	act(() => root?.unmount());
	host?.remove();
	root = null;
	host = null;
});

function mount(href: string, onOpenLink?: (url: string) => void): HTMLElement {
	const link = parseVideoLink(href);
	if (!link) {
		throw new Error(`not a video link: ${href}`);
	}
	const element = document.createElement("div");
	document.body.append(element);
	host = element;
	const mounted = createRoot(element);
	root = mounted;
	act(() => {
		mounted.render(<VideoLinkEmbed link={link} onOpenLink={onOpenLink} />);
	});
	return element;
}

function pressPlay(element: HTMLElement): void {
	const button = element.querySelector("button");
	if (!button) {
		throw new Error("no play button");
	}
	act(() => {
		button.click();
	});
}

const YOUTUBE = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";

describe("VideoLinkEmbed", () => {
	test("a provider link shows a still and no iframe until play", () => {
		const element = mount(YOUTUBE);
		expect(element.querySelector("iframe")).toBeNull();
		expect(element.querySelector("img")?.getAttribute("src")).toBe(
			"https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg"
		);

		pressPlay(element);
		const frame = element.querySelector("iframe");
		expect(frame?.getAttribute("src")).toStartWith(
			"https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?"
		);
		expect(element.querySelector("button")).toBeNull();
	});

	test("a refused frame brings the still back and opens the page", () => {
		const opened: string[] = [];
		const element = mount(YOUTUBE, (url) => opened.push(url));
		pressPlay(element);
		expect(element.querySelector("iframe")).not.toBeNull();

		const violation = new Event("securitypolicyviolation");
		Object.assign(violation, {
			blockedURI: "https://www.youtube-nocookie.com",
			effectiveDirective: "frame-src",
		});
		act(() => {
			document.dispatchEvent(violation);
		});
		expect(element.querySelector("iframe")).toBeNull();
		expect(opened).toEqual([YOUTUBE]);

		// Play now goes straight to the browser: no second empty frame.
		pressPlay(element);
		expect(element.querySelector("iframe")).toBeNull();
		expect(opened).toEqual([YOUTUBE, YOUTUBE]);
	});

	test("another origin's violation leaves the player alone", () => {
		const element = mount(YOUTUBE);
		pressPlay(element);
		const violation = new Event("securitypolicyviolation");
		Object.assign(violation, {
			blockedURI: "https://example.com",
			effectiveDirective: "frame-src",
		});
		act(() => {
			document.dispatchEvent(violation);
		});
		expect(element.querySelector("iframe")).not.toBeNull();
	});

	test("a direct file link gets Ryu's own player, not an iframe", () => {
		const element = mount("https://example.com/clips/launch%20cut.mp4");
		expect(element.querySelector("iframe")).toBeNull();
		expect(element.querySelector("video")).not.toBeNull();
		expect(
			element
				.querySelector('[data-slot="video-player-start"]')
				?.getAttribute("aria-label")
		).toContain("launch cut.mp4");
	});

	test("a portrait file narrows so its long edge stays in the budget", () => {
		const element = mount("https://example.com/clips/dance.mp4");
		const frame = element.querySelector<HTMLElement>(
			'[data-slot="video-file-embed"]'
		);
		expect(frame?.style.getPropertyValue("--video-embed-max-width")).toBe(
			"360px"
		);

		const video = element.querySelector("video");
		if (!video) {
			throw new Error("no video element");
		}
		Object.defineProperty(video, "videoWidth", { value: 480 });
		Object.defineProperty(video, "videoHeight", { value: 640 });
		act(() => {
			video.dispatchEvent(new Event("loadedmetadata"));
		});
		expect(frame?.style.getPropertyValue("--video-embed-max-width")).toBe(
			"270px"
		);
	});
});
