import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// One carousel card keeps its picture's own shape inside the ring's box and
// reports its height once the picture loads.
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

const { CarouselCard, fitToBox } = await import("./image-carousel-card.tsx");
const { BOX_H, BOX_W } = await import("./image-carousel-ring.ts");

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
	act(() => root?.unmount());
	host?.remove();
	root = null;
	host = null;
});

describe("fitToBox", () => {
	test("a wide picture fills the box width", () => {
		expect(fitToBox(1600, 900)).toEqual({
			h: Math.round(900 * (BOX_W / 1600)),
			w: BOX_W,
		});
	});

	test("a tall picture fills the box height", () => {
		expect(fitToBox(900, 1600)).toEqual({
			h: BOX_H,
			w: Math.round(900 * (BOX_H / 1600)),
		});
	});

	test("a picture with no size is ignored", () => {
		expect(fitToBox(0, 100)).toBeNull();
	});
});

test("the card shows its picture, marks the front and reports its height", () => {
	const heights: number[] = [];
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	act(() =>
		root?.render(
			<CarouselCard
				cardRef={() => undefined}
				image={{ filename: "fox.png", id: "1", url: "blob:fox" }}
				isFront
				off
				onHeight={(height) => heights.push(height)}
				zoomable
			/>
		)
	);
	const card = host.querySelector<HTMLElement>(
		'[data-testid="message-image-attachment"]'
	);
	const img = card?.querySelector("img");
	expect(card?.dataset.front).toBe("true");
	expect(img?.getAttribute("alt")).toBe("fox.png");
	if (!img) {
		throw new Error("no image");
	}
	Object.defineProperty(img, "naturalWidth", { value: 1600 });
	Object.defineProperty(img, "naturalHeight", { value: 900 });
	act(() => {
		img.dispatchEvent(new Event("load"));
	});
	expect(heights).toEqual([Math.round(900 * (BOX_W / 1600))]);
	expect(card?.style.width).toBe(`${BOX_W}px`);
});
