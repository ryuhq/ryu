import { afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { createRoot } = await import("react-dom/client");
const { PinnedSummarySlot } = await import("./pinned-summary-slot.tsx");

const CARD_HEIGHT = 132;
let root: Root | null = null;
let host: HTMLElement | null = null;
let restoreOffsetHeight: (() => void) | null = null;

beforeEach(() => {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	// happy-dom has no layout: give the card wrapper a measured height.
	const original = Object.getOwnPropertyDescriptor(
		HTMLElement.prototype,
		"offsetHeight"
	);
	Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
		configurable: true,
		get() {
			return this.querySelector?.("[data-testid='card']") ? CARD_HEIGHT : 0;
		},
	});
	restoreOffsetHeight = () => {
		if (original) {
			Object.defineProperty(HTMLElement.prototype, "offsetHeight", original);
		}
	};
});

afterEach(() => {
	act(() => root?.unmount());
	host?.remove();
	restoreOffsetHeight?.();
	root = null;
	host = null;
});

function slotElement(): HTMLElement {
	const slot = host?.firstElementChild;
	if (!(slot instanceof HTMLElement)) {
		throw new Error("slot not rendered");
	}
	return slot;
}

test("a pinned card joins the transcript inset instead of a side column", () => {
	act(() =>
		root?.render(
			<PinnedSummarySlot
				renderPinnedSummary={() => <div data-testid="card">summary</div>}
			>
				<p>chat</p>
			</PinnedSummarySlot>
		)
	);
	const card = host?.querySelector("[data-testid='card']");
	expect(card).not.toBeNull();
	// Aligned with the transcript column, not docked at the edge.
	expect(card?.parentElement?.className).toContain("mx-auto");
	expect(card?.parentElement?.className).toContain(
		"max-w-[calc(var(--an-max-width,880px)_+_var(--spacing)*6)]"
	);
	// The card height plus an 8px gap pushes the first message below it.
	expect(
		slotElement().style.getPropertyValue("--ryu-pinned-summary-inset")
	).toBe(`${CARD_HEIGHT + 8}px`);
	expect(host?.textContent).toContain("chat");
});

test("without a pinned summary the chat keeps its normal inset", () => {
	act(() =>
		root?.render(
			<PinnedSummarySlot renderPinnedSummary={null}>
				<p>chat</p>
			</PinnedSummarySlot>
		)
	);
	expect(host?.querySelector("[data-testid='card']")).toBeNull();
	expect(
		slotElement().style.getPropertyValue("--ryu-pinned-summary-inset")
	).toBe("0px");
});
