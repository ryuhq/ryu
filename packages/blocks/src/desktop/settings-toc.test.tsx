import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// "On this page" for settings: the list is read from the pane's section
// titles, skips titles nested inside cards, hides itself below two entries,
// and a click scrolls the pane to that section and marks it.
const registeredDom = globalThis.document === undefined;
if (registeredDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
// happy-dom lays nothing out; every title counts as on screen.
Reflect.set(Element.prototype, "getClientRects", () => [{}]);
Reflect.set(window, "matchMedia", (query: string) => ({
	addEventListener: () => undefined,
	addListener: () => undefined,
	matches: query.includes("prefers-reduced-motion"),
	media: query,
	removeEventListener: () => undefined,
	removeListener: () => undefined,
}));
afterAll(async () => {
	if (registeredDom) {
		await GlobalRegistrator.unregister();
	}
});

const { SETTINGS_TOC_TITLE_SLOT } = await import("./settings-toc-slot.ts");
const { SettingsToc, SettingsTocScrollerProvider } = await import(
	"./settings-toc.tsx"
);

let root: Root | null = null;
let host: HTMLElement | null = null;
let pane: HTMLElement | null = null;

afterEach(() => {
	act(() => root?.unmount());
	host?.remove();
	pane?.remove();
	root = null;
	host = null;
	pane = null;
});

/** A pane whose titles are the given names; `nested` ones sit inside a card. */
function makePane(titles: string[], nested: string[] = []): HTMLElement {
	pane = document.createElement("div");
	for (const name of [...titles, ...nested]) {
		const title = document.createElement("h3");
		title.dataset.slot = SETTINGS_TOC_TITLE_SLOT;
		title.textContent = name;
		if (nested.includes(name)) {
			const card = document.createElement("div");
			card.dataset.slot = "settings-card";
			card.append(title);
			pane.append(card);
		} else {
			pane.append(title);
		}
	}
	document.body.append(pane);
	return pane;
}

function mountToc(scroller: HTMLElement): HTMLElement {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	act(() =>
		root?.render(
			<SettingsTocScrollerProvider scroller={scroller}>
				<SettingsToc />
			</SettingsTocScrollerProvider>
		)
	);
	return host;
}

const entries = (container: HTMLElement) =>
	[...container.querySelectorAll("button")].map((b) => b.textContent);

describe("SettingsToc", () => {
	test("lists the pane's section titles in order, skipping card titles", () => {
		const container = mountToc(
			makePane(["General", "Appearance", "Advanced"], ["Inside a card"])
		);
		expect(entries(container)).toEqual(["General", "Appearance", "Advanced"]);
		expect(container.querySelector("nav")?.dataset.slot).toBe("settings-toc");
	});

	test("a pane with one section shows no list", () => {
		const container = mountToc(makePane(["General"]));
		expect(container.querySelector("nav")).toBeNull();
	});

	test("a click scrolls the pane to that section and marks it", () => {
		const scroller = makePane(["General", "Appearance", "Advanced"]);
		const calls: ScrollToOptions[] = [];
		Reflect.set(scroller, "scrollTo", (options: ScrollToOptions) => {
			calls.push(options);
		});
		const container = mountToc(scroller);
		const third = [...container.querySelectorAll("button")][2];
		act(() => third?.click());
		expect(third?.getAttribute("aria-current")).toBe("location");
		expect(calls).toHaveLength(1);
		expect(calls[0]?.behavior).toBe("auto");
	});
});
