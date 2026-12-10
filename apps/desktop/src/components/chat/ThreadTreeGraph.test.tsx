import { afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type {
	SessionSummary,
	ThreadTreeNode,
} from "@/src/lib/api/hierarchy.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// The test DOM lays nothing out, so every element is 0 by 0. The graph reads
// the size of its frame for the first view and to tell whether a focused box
// is inside it, so the frame gets the size it has in the Sessions panel.
const FRAME = { clientHeight: 448, clientWidth: 704 };
const original = {
	clientHeight: Object.getOwnPropertyDescriptor(
		HTMLElement.prototype,
		"clientHeight"
	),
	clientWidth: Object.getOwnPropertyDescriptor(
		HTMLElement.prototype,
		"clientWidth"
	),
};

const { createRoot } = await import("react-dom/client");
const { buildSubagentTree } = await import("@/src/lib/subagent-tree.ts");
const { ThreadTreeGraph } = await import("./ThreadTreeGraph.tsx");

let container: HTMLDivElement;
let root: Root;
const opened: [string, string | undefined][] = [];
const open = (id: string, title?: string) => {
	opened.push([id, title]);
};

beforeEach(() => {
	for (const [name, value] of Object.entries(FRAME)) {
		Object.defineProperty(HTMLElement.prototype, name, {
			configurable: true,
			get: () => value,
		});
	}
	opened.length = 0;
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	for (const [name, descriptor] of Object.entries(original)) {
		if (descriptor) {
			Object.defineProperty(HTMLElement.prototype, name, descriptor);
		} else {
			Reflect.deleteProperty(HTMLElement.prototype, name);
		}
	}
});

function wire(
	id: string,
	parent: string | null,
	extra: Partial<SessionSummary> = {}
): ThreadTreeNode {
	return {
		conversation: {
			agent_id: null,
			id,
			message_count: 0,
			run_status: null,
			title: `Title ${id}`,
			updated_at: 1,
			...extra,
		},
		parent_id: parent,
	};
}

// root (by Scout)
//   a (running)
//     a1 (waiting for the user)
//       a1x (failed)
//     a2 (no title)
//   b (completed, by Quill)
const NEST = [
	wire("root", null, { agent_id: "scout", thread_role: "main" }),
	wire("a", "root", { run_status: "running" }),
	wire("b", "root", { agent_id: "quill", run_status: "completed" }),
	wire("a1", "a", { run_status: "awaiting_input" }),
	wire("a2", "a", { title: null }),
	wire("a1x", "a1", { run_status: "failed" }),
];
const NAMES: Record<string, string> = { quill: "Quill", scout: "Scout" };

/** The canvas takes its boxes in an effect, so a short wait follows a change. */
async function settle() {
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 20));
	});
}

async function render(
	currentId = "a1",
	nodes: ThreadTreeNode[] = NEST,
	truncated = false
) {
	await act(async () => {
		root.render(
			<ThreadTreeGraph
				currentId={currentId}
				onOpenConversation={open}
				roots={buildSubagentTree(nodes, (id) => NAMES[id])}
				truncated={truncated}
			/>
		);
	});
	await settle();
}

const boxes = () => [
	...container.querySelectorAll<HTMLElement>("[data-graph-node]"),
];
const box = (id: string) => {
	const found = container.querySelector<HTMLElement>(
		`[data-graph-node="${id}"]`
	);
	if (!found) {
		throw new Error(`no box ${id}`);
	}
	return found;
};
const ids = () =>
	boxes()
		.map((item) => item.dataset.graphNode)
		.sort();
const part = (id: string, name: string) =>
	box(id).querySelector(`[data-testid="thread-graph-${name}"]`)?.textContent;
const frameOf = (id: string) => {
	const frame = box(id).closest<HTMLElement>(
		'[data-testid="thread-graph-node"]'
	);
	if (!frame) {
		throw new Error(`no frame around ${id}`);
	}
	return frame;
};
const toggleOf = (id: string) =>
	frameOf(id).querySelector<HTMLElement>('[data-testid="thread-graph-toggle"]');
const focusedId = () =>
	document.activeElement?.getAttribute("data-graph-node") ?? null;

async function press(key: string, init: KeyboardEventInit = {}) {
	const from = document.activeElement;
	if (!from) {
		throw new Error("nothing is focused");
	}
	const event = new KeyboardEvent("keydown", {
		bubbles: true,
		cancelable: true,
		key,
		...init,
	});
	await act(async () => {
		from.dispatchEvent(event);
	});
	await settle();
	return event;
}

async function focus(id: string) {
	await act(async () => box(id).focus());
	await settle();
}

async function fold(id: string) {
	await act(async () => toggleOf(id)?.click());
	await settle();
}

test("every thread of the nest gets one box with its title, bot and state", async () => {
	await render();
	const graph = container.querySelector('[data-testid="thread-graph"]');
	expect(graph?.getAttribute("aria-label")).toBe("Session graph");
	expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "root"]);
	expect(part("root", "title")).toBe("Title root");
	expect(part("root", "agent")).toBe("Scout");
	expect(part("root", "state")).toBe("Idle");
	expect(part("a", "state")).toBe("Running");
	expect(part("a1", "state")).toBe("Waiting");
	expect(part("a1x", "state")).toBe("Failed");
	expect(part("b", "state")).toBe("Done");
	expect(part("b", "agent")).toBe("Quill");
	// A thread without a title still has a name to read.
	expect(part("a2", "title")).toBe("Session");
	expect(
		["root", "a", "a1", "a1x", "a2", "b"].map((id) => [
			id,
			frameOf(id).dataset.depth,
			frameOf(id).dataset.state,
		])
	).toEqual([
		["root", "0", "idle"],
		["a", "1", "running"],
		["a1", "2", "waiting"],
		["a1x", "3", "failed"],
		["a2", "2", "idle"],
		["b", "1", "done"],
	]);
});

test("the open thread is marked and is the one box that takes Tab", async () => {
	await render("a1");
	expect(
		boxes()
			.filter((item) => item.getAttribute("aria-current") === "page")
			.map((item) => item.dataset.graphNode)
	).toEqual(["a1"]);
	expect(
		boxes()
			.filter((item) => item.tabIndex === 0)
			.map((item) => item.dataset.graphNode)
	).toEqual(["a1"]);
});

test("a nest that does not hold the open thread gives Tab to its top box", async () => {
	await render("elsewhere");
	expect(
		boxes()
			.filter((item) => item.tabIndex === 0)
			.map((item) => item.dataset.graphNode)
	).toEqual(["root"]);
	expect(
		boxes().some((item) => item.getAttribute("aria-current") === "page")
	).toBe(false);
});

test("a box opens its thread, with the title for the tab", async () => {
	await render();
	await act(async () => box("b").click());
	await act(async () => box("a2").click());
	expect(opened).toEqual([
		["b", "Title b"],
		["a2", undefined],
	]);
});

test("only a thread with sessions below it has a fold control, named after it", async () => {
	await render();
	expect(
		["root", "a", "a1", "a1x", "a2", "b"].filter((id) => toggleOf(id) !== null)
	).toEqual(["root", "a", "a1"]);
	expect(toggleOf("a")?.getAttribute("aria-label")).toBe("Collapse Title a");
	expect(toggleOf("a")?.getAttribute("aria-expanded")).toBe("true");
});

test("folding a box hides the branch below it and says how many threads it hides", async () => {
	await render();
	await fold("a");
	expect(ids()).toEqual(["a", "b", "root"]);
	expect(toggleOf("a")?.getAttribute("aria-expanded")).toBe("false");
	expect(toggleOf("a")?.getAttribute("aria-label")).toBe("Expand Title a");
	expect(
		frameOf("a").querySelector('[data-testid="thread-graph-hidden"]')
			?.textContent
	).toBe("3");
	// Folding does not open the thread.
	expect(opened).toEqual([]);
	await fold("a");
	expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "root"]);
});

test("the arrow keys walk the nest: up to the parent, down to the first session, along a level", async () => {
	await render();
	await focus("a");
	await press("ArrowDown");
	expect(focusedId()).toBe("a1");
	await press("ArrowRight");
	expect(focusedId()).toBe("a2");
	await press("ArrowLeft");
	expect(focusedId()).toBe("a1");
	await press("ArrowUp");
	expect(focusedId()).toBe("a");
	await press("ArrowRight");
	expect(focusedId()).toBe("b");
	await press("ArrowUp");
	expect(focusedId()).toBe("root");
});

test("a key that moved the focus is taken; one with nowhere to go is left to the browser", async () => {
	await render();
	await focus("root");
	const up = await press("ArrowUp");
	expect(focusedId()).toBe("root");
	expect(up.defaultPrevented).toBe(false);
	const down = await press("ArrowDown");
	expect(focusedId()).toBe("a");
	expect(down.defaultPrevented).toBe(true);
	// With a modifier the key belongs to the app or the browser.
	const held = await press("ArrowDown", { ctrlKey: true });
	expect(focusedId()).toBe("a");
	expect(held.defaultPrevented).toBe(false);
});

test("ArrowDown on a folded box unfolds it first, then goes in", async () => {
	await render();
	await fold("a");
	await focus("a");
	const unfold = await press("ArrowDown");
	expect(unfold.defaultPrevented).toBe(true);
	expect(focusedId()).toBe("a");
	expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "root"]);
	await press("ArrowDown");
	expect(focusedId()).toBe("a1");
});

test("a tree that Core cut short says so under the picture", async () => {
	await render("a1", NEST, false);
	expect(
		container.querySelector('[data-testid="thread-graph-truncated"]')
	).toBeNull();
	await render("a1", NEST, true);
	expect(
		container.querySelector('[data-testid="thread-graph-truncated"]')
			?.textContent
	).toBe("Showing part of this session tree. It is too large to list in full.");
});

test("with the Arabic pack and the catalog the app loads, every word of a box reads in Arabic", async () => {
	// The app imports the official catalogs in LanguagePackBridge.tsx; without
	// them only the built-in pack's few words would be Arabic.
	await import("@ryu/i18n/official-catalog");
	const { I18nProvider } = await import("@ryu/i18n/react");
	const nest = [
		...NEST,
		wire("i", "root", { run_status: "interrupted" }),
		wire("c", "root", { run_status: "completed" }),
	];
	await act(async () => {
		root.render(
			<I18nProvider initialPackId="official/ar">
				<ThreadTreeGraph
					currentId="a"
					onOpenConversation={open}
					roots={buildSubagentTree(nest, (id) => NAMES[id])}
				/>
			</I18nProvider>
		);
	});
	// The catalog is a chunk of its own; the boxes follow when it arrives.
	for (let tries = 0; tries < 200 && part("a", "state") === "Running"; ) {
		tries += 1;
		await settle();
	}
	expect(part("a", "state")).toBe("قيد التشغيل");
	expect(part("i", "state")).toBe("تمت المقاطعة");
	expect(part("c", "state")).toBe("تم");
	expect(part("a1", "state")).toBe("قيد الانتظار");
	expect(part("a1x", "state")).toBe("فشل");
	expect(part("root", "state")).toBe("خامل");
	expect(
		container
			.querySelector('[data-testid="thread-graph"]')
			?.getAttribute("aria-label")
	).toBe("الرسم البياني للجلسات");
});
