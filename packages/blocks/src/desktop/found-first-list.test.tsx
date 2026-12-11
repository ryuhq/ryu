import { afterAll, afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

const ownsDom = typeof document === "undefined";
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { FoundFirstList } = await import("./found-first-list.tsx");

interface Row {
	id: string;
	name: string;
}

const row = (name: string): Row => ({ id: name.toLowerCase(), name });
const FOUND = [row("Ryu"), row("Codex")];
const OTHERS = [row("Goose"), row("Cursor"), row("Devin")];

let unmount: (() => Promise<void>) | undefined;

afterEach(async () => {
	await unmount?.();
	unmount = undefined;
	document.body.innerHTML = "";
});

afterAll(async () => {
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

async function mount(
	props: {
		defaultOpen?: boolean;
		isPinned?: (item: Row) => boolean;
		others?: Row[];
		upFront?: Row[];
	} = {}
) {
	await unmount?.();
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	const render = (next: typeof props) =>
		act(async () => {
			root.render(
				<FoundFirstList
					ariaLabel="Chat model"
					defaultOpen={next.defaultOpen}
					isPinned={next.isPinned}
					others={next.others ?? OTHERS}
					othersLabel="Looking for another provider?"
					renderRow={(item: Row) => (
						<button data-row={item.id} type="button">
							{item.name}
						</button>
					)}
					rowKey={(item: Row) => item.id}
					upFront={next.upFront ?? FOUND}
				/>
			);
		});
	await render(props);
	unmount = async () => {
		await act(async () => root.unmount());
		container.remove();
	};
	return { container, render };
}

// The rows a reader can reach: a closing panel may stay in the tree, hidden.
const rowIds = (container: HTMLElement) =>
	Array.from(container.querySelectorAll("[data-row]"))
		.filter((node) => node.closest("[hidden]") === null)
		.map((node) => node.getAttribute("data-row"));

const trigger = (container: HTMLElement) =>
	container.querySelector<HTMLButtonElement>(
		'[data-slot="found-first-others-trigger"]'
	);

async function press(button: HTMLButtonElement | null) {
	if (!button) {
		throw new Error("the section has no button");
	}
	await act(async () => {
		button.click();
	});
	// Let the panel finish opening or closing.
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 50));
	});
}

test("the found rows show at once and the rest stays behind one closed section", async () => {
	const { container } = await mount();
	expect(rowIds(container)).toEqual(["ryu", "codex"]);
	const button = trigger(container);
	expect(button?.textContent).toContain("Looking for another provider?");
	// The number of rows behind the section is on its label.
	expect(
		container.querySelector('[data-slot="found-first-others-count"]')
			?.textContent
	).toBe("3");
	expect(button?.getAttribute("aria-expanded")).toBe("false");
	expect(
		container
			.querySelector('[data-slot="found-first-list"]')
			?.getAttribute("aria-label")
	).toBe("Chat model");
});

test("the section is a real disclosure: opening it shows the other rows under the found ones", async () => {
	const { container } = await mount();
	await press(trigger(container));
	expect(trigger(container)?.getAttribute("aria-expanded")).toBe("true");
	expect(rowIds(container)).toEqual([
		"ryu",
		"codex",
		"goose",
		"cursor",
		"devin",
	]);
	// The button names the panel it opens.
	const controls = trigger(container)?.getAttribute("aria-controls");
	expect(controls).toBeTruthy();
	expect(
		container.querySelector(`[id="${controls}"] [data-row="goose"]`)
	).not.toBeNull();
	await press(trigger(container));
	expect(trigger(container)?.getAttribute("aria-expanded")).toBe("false");
	expect(rowIds(container)).toEqual(["ryu", "codex"]);
});

test("with nothing found the section is open, so the list is never one closed line", async () => {
	const { container } = await mount({ upFront: [] });
	expect(trigger(container)?.getAttribute("aria-expanded")).toBe("true");
	expect(rowIds(container)).toEqual(["goose", "cursor", "devin"]);
});

test("the caller's rule decides the default, whatever is up front", async () => {
	const open = await mount({ defaultOpen: true });
	expect(rowIds(open.container)).toHaveLength(5);
	const closed = await mount({ defaultOpen: false, upFront: [] });
	expect(rowIds(closed.container)).toEqual([]);
	expect(trigger(closed.container)?.getAttribute("aria-expanded")).toBe(
		"false"
	);
});

test("the default follows the rows until the user toggles, and their choice then holds", async () => {
	// The list fills in after the first paint: nothing found yet, so open.
	const { container, render } = await mount({ upFront: [] });
	expect(trigger(container)?.getAttribute("aria-expanded")).toBe("true");
	// Found rows arrive: the rule now says closed.
	await render({ upFront: FOUND });
	expect(trigger(container)?.getAttribute("aria-expanded")).toBe("false");
	// The user opens it; a later change of the rows does not close it again.
	await press(trigger(container));
	await render({ upFront: [] });
	await render({ upFront: FOUND });
	expect(trigger(container)?.getAttribute("aria-expanded")).toBe("true");
});

test("the open state is not stored: a new mount starts from the rule again", async () => {
	const first = await mount();
	await press(trigger(first.container));
	expect(rowIds(first.container)).toHaveLength(5);
	const second = await mount();
	expect(trigger(second.container)?.getAttribute("aria-expanded")).toBe(
		"false"
	);
	expect(rowIds(second.container)).toEqual(["ryu", "codex"]);
});

test("no section at all when every row is up front", async () => {
	const { container } = await mount({ others: [] });
	expect(trigger(container)).toBeNull();
	expect(rowIds(container)).toEqual(["ryu", "codex"]);
});

test("a pinned row of the section stays in view when it is closed and keeps its place when it is open", async () => {
	const { container } = await mount({
		isPinned: (item: Row) => item.id === "cursor",
	});
	expect(trigger(container)?.getAttribute("aria-expanded")).toBe("false");
	expect(rowIds(container)).toEqual(["ryu", "codex", "cursor"]);
	expect(
		container.querySelector(
			'[data-slot="found-first-pinned"] [data-row="cursor"]'
		)
	).not.toBeNull();
	// It still belongs to the section, so the count does not change.
	expect(
		container.querySelector('[data-slot="found-first-others-count"]')
			?.textContent
	).toBe("3");
	await press(trigger(container));
	expect(rowIds(container)).toEqual([
		"ryu",
		"codex",
		"goose",
		"cursor",
		"devin",
	]);
	expect(
		container.querySelector('[data-slot="found-first-pinned"]')
	).toBeNull();
});
