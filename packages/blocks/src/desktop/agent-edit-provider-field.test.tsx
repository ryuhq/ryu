import { afterAll, afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

const ownsDom = typeof document === "undefined";
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AgentProviderField } = await import("./agent-edit-provider-field.tsx");
type Props = import("./agent-edit-provider-field.tsx").AgentProviderFieldProps;
type Row = import("./agent-edit-provider-field.tsx").AgentProviderRow;

// Two ready, two found, three not installed, one blocked, one unavailable,
// then the custom command, which has no state of its own.
const ROWS: Row[] = [
	{ id: "acp:pi", name: "Ryu", state: "ready", upFront: true },
	{ id: "acp:claude", name: "Claude Code", state: "ready", upFront: true },
	{ id: "acp:codex", name: "Codex", state: "found", upFront: true },
	{ id: "acp:gemini", name: "Gemini CLI", state: "found", upFront: true },
	{ id: "acp:opencode", name: "opencode", state: "not-installed" },
	{ id: "acp:goose", name: "Goose", state: "not-installed" },
	{ id: "acp:qwen", name: "Qwen Code", state: "not-installed" },
	{ id: "acp:cursor", name: "Cursor", state: "blocked" },
	{ id: "acp:devin", name: "Devin", state: "unavailable" },
	{ id: "custom", name: "Run a custom agent command…", upFront: true },
];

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

interface Mounted {
	container: HTMLElement;
	picks: string[];
	render: (next: Partial<Props>) => Promise<void>;
	setUps: { count: number };
}

async function mount(props: Partial<Props> = {}): Promise<Mounted> {
	await unmount?.();
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	const picks: string[] = [];
	const setUps = { count: 0 };
	const render = (next: Partial<Props>) =>
		act(async () => {
			root.render(
				<AgentProviderField
					onPick={(id) => picks.push(id)}
					onSetUp={() => {
						setUps.count += 1;
					}}
					rows={ROWS}
					value="acp:pi"
					{...next}
				/>
			);
		});
	await render(props);
	unmount = async () => {
		await act(async () => root.unmount());
		container.remove();
	};
	return { container, picks, render, setUps };
}

const rowButtons = (container: HTMLElement) =>
	Array.from(
		container.querySelectorAll<HTMLButtonElement>("[data-provider-id]")
	).filter((node) => node.closest("[hidden]") === null);

const rowIds = (container: HTMLElement) =>
	rowButtons(container).map((node) => node.getAttribute("data-provider-id"));

const rowButton = (container: HTMLElement, id: string) =>
	rowButtons(container).find(
		(node) => node.getAttribute("data-provider-id") === id
	) ?? null;

const othersTrigger = (container: HTMLElement) =>
	container.querySelector<HTMLButtonElement>(
		'[data-slot="found-first-others-trigger"]'
	);

const statusText = (container: HTMLElement) =>
	container.querySelector('[data-slot="provider-status"]')?.textContent ?? "";

const buttonNamed = (container: HTMLElement, name: string) =>
	Array.from(
		container.querySelectorAll<HTMLButtonElement>(
			'[data-slot="provider-status"] button'
		)
	).find((node) => node.textContent === name) ?? null;

async function click(button: HTMLButtonElement | null) {
	if (!button) {
		throw new Error("the button is not on screen");
	}
	await act(async () => {
		button.click();
	});
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 50));
	});
}

async function openOthers(container: HTMLElement) {
	await click(othersTrigger(container));
	if (othersTrigger(container)?.getAttribute("aria-expanded") !== "true") {
		throw new Error("the section did not open");
	}
}

test("ready and found providers show at once; every other row is behind one closed section", async () => {
	const { container } = await mount();
	expect(rowIds(container)).toEqual([
		"acp:pi",
		"acp:claude",
		"acp:codex",
		"acp:gemini",
		"custom",
	]);
	const trigger = othersTrigger(container);
	expect(trigger?.getAttribute("aria-expanded")).toBe("false");
	expect(trigger?.textContent).toContain("Looking for another provider?");
	expect(trigger?.textContent).toContain("5");
});

test("each row reads its name with one state word, in the list's order", async () => {
	const { container } = await mount();
	await openOthers(container);
	expect(
		rowButtons(container).map((node) => [
			node.querySelector("[title]")?.textContent,
			node.querySelector('[data-slot="provider-state"]')?.textContent ?? null,
		])
	).toEqual([
		["Ryu", "Ready"],
		["Claude Code", "Ready"],
		["Codex", "Found on this computer"],
		["Gemini CLI", "Found on this computer"],
		["Run a custom agent command…", null],
		["opencode", "Not installed"],
		["Goose", "Not installed"],
		["Qwen Code", "Not installed"],
		["Cursor", "Blocked by your organization"],
		["Devin", "Not available on this computer"],
	]);
	// The state word is part of the row's accessible name.
	expect(rowButton(container, "acp:cursor")?.textContent).toBe(
		"CursorBlocked by your organization"
	);
});

test("the chosen provider is always visible, also when it belongs to the collapsed rows", async () => {
	const { container } = await mount({ value: "acp:goose" });
	expect(othersTrigger(container)?.getAttribute("aria-expanded")).toBe("false");
	expect(rowIds(container)).toContain("acp:goose");
	expect(rowButton(container, "acp:goose")?.getAttribute("aria-pressed")).toBe(
		"true"
	);
	expect(rowButton(container, "acp:pi")?.getAttribute("aria-pressed")).toBe(
		"false"
	);
	// It shows under the closed section, which it still belongs to.
	expect(
		rowButton(container, "acp:goose")?.closest(
			'[data-slot="found-first-pinned"]'
		)
	).not.toBeNull();
	expect(othersTrigger(container)?.textContent).toContain("5");
});

test("with nothing ready and nothing found the section starts open", async () => {
	const { container } = await mount({
		rows: ROWS.filter((row) => !row.upFront || row.id === "custom"),
		value: "",
	});
	expect(othersTrigger(container)?.getAttribute("aria-expanded")).toBe("true");
	expect(rowIds(container)).toContain("acp:opencode");
});

test("rendering, a new value and focus report no pick; a click on a row reports exactly one", async () => {
	const { container, picks, render } = await mount({ value: "acp:goose" });
	await render({ value: "acp:codex" });
	await render({ value: "acp:goose" });
	await act(async () => {
		rowButton(container, "acp:goose")?.focus();
	});
	expect(picks).toEqual([]);
	await click(rowButton(container, "acp:codex"));
	expect(picks).toEqual(["acp:codex"]);
});

test("a row picked inside the section keeps its place and the focus", async () => {
	const { container, picks, render } = await mount();
	await openOthers(container);
	const before = rowButton(container, "acp:goose");
	before?.focus();
	await click(before);
	expect(picks).toEqual(["acp:goose"]);
	// The host stores the choice; nothing moves under the pointer.
	await render({ value: "acp:goose" });
	const after = rowButton(container, "acp:goose");
	expect(after).toBe(before);
	expect(after?.closest('[data-slot="found-first-others"]')).not.toBeNull();
	expect(after?.getAttribute("aria-pressed")).toBe("true");
	expect(document.activeElement).toBe(after);
	// Closing the section keeps the chosen row in view.
	await click(othersTrigger(container));
	expect(rowIds(container)).toContain("acp:goose");
});

test("a blocked or unavailable row stays reachable, says why, and reports no pick", async () => {
	const { container, picks } = await mount();
	await openOthers(container);
	for (const id of ["acp:cursor", "acp:devin"]) {
		const button = rowButton(container, id);
		expect(button?.getAttribute("aria-disabled")).toBe("true");
		// Focusable, so a keyboard or screen reader user reaches the reason.
		expect(button?.disabled).toBe(false);
		await click(button);
	}
	expect(picks).toEqual([]);
	await click(rowButton(container, "acp:opencode"));
	expect(picks).toEqual(["acp:opencode"]);
});

test("a locked editor reports no pick and offers no working button", async () => {
	const { container, picks, setUps } = await mount({
		disabled: true,
		status: { canSetUp: true, kind: "not-installed", name: "Goose" },
		value: "acp:goose",
	});
	await click(rowButton(container, "acp:codex"));
	await click(buttonNamed(container, "Set up Goose"));
	expect(picks).toEqual([]);
	expect(setUps.count).toBe(0);
});

test("a bot opened on a provider that is not added shows its state with a Set up button", async () => {
	const { container, picks, setUps } = await mount({
		status: { canSetUp: true, kind: "not-installed", name: "Goose" },
		value: "acp:goose",
	});
	expect(statusText(container)).toContain("Not installed");
	// Nothing was reported for showing it.
	expect(picks).toEqual([]);
	expect(setUps.count).toBe(0);
	await click(buttonNamed(container, "Set up Goose"));
	expect(setUps.count).toBe(1);
});

test("a running setup is announced in the row and under the list", async () => {
	const rows = ROWS.map((row) =>
		row.id === "acp:goose" ? { ...row, state: "setting-up" as const } : row
	);
	const { container } = await mount({
		rows,
		status: { explain: true, kind: "setting-up", name: "Goose" },
		value: "acp:goose",
	});
	const row = rowButton(container, "acp:goose");
	expect(row?.getAttribute("aria-busy")).toBe("true");
	expect(row?.textContent).toContain("Setting up…");
	const status = container.querySelector('[data-slot="provider-status"]');
	expect(status?.getAttribute("aria-live")).toBe("polite");
	expect(status?.textContent).toContain("Setting up Goose…");
	// The first setup of a session says what it does.
	expect(status?.textContent).toContain(
		"Ryu downloads the Goose adapter and adds it to this computer."
	);
	expect(buttonNamed(container, "Retry")).toBeNull();
});

test("the sentence about the download shows only when the host asks for it", async () => {
	const { container } = await mount({
		status: { kind: "setting-up", name: "Goose" },
		value: "acp:goose",
	});
	expect(statusText(container)).toBe("Setting up Goose…");
});

test("a failed setup shows the node's reason and a Retry that reports once per click", async () => {
	const { container, setUps } = await mount({
		status: {
			canSetUp: true,
			kind: "failed",
			name: "Goose",
			reason: "agent 'acp:goose' is blocked by organization policy",
		},
		value: "acp:goose",
	});
	const alert = container.querySelector('[role="alert"]');
	expect(alert?.textContent).toContain("Could not set up Goose.");
	expect(
		container.querySelector('[data-slot="provider-reason"]')?.textContent
	).toBe("agent 'acp:goose' is blocked by organization policy");
	await click(buttonNamed(container, "Retry"));
	expect(setUps.count).toBe(1);
});

test("without the install permission the line asks for an admin and offers no button", async () => {
	const { container } = await mount({
		status: { kind: "ask-admin", name: "Goose" },
		value: "acp:goose",
	});
	expect(statusText(container)).toBe("Ask an admin to add Goose.");
	expect(
		container.querySelectorAll('[data-slot="provider-status"] button')
	).toHaveLength(0);
});

test("a blocked or unavailable choice says its state and offers nothing to press", async () => {
	for (const [kind, text] of [
		["blocked", "Blocked by your organization"],
		["unavailable", "Not available on this computer"],
	] as const) {
		const { container } = await mount({
			status: { canSetUp: true, kind, name: "Cursor" },
			value: "acp:cursor",
		});
		expect(statusText(container)).toBe(text);
		expect(
			container.querySelectorAll('[data-slot="provider-status"] button')
		).toHaveLength(0);
	}
});

test("the status region is in the tree before it has anything to say", async () => {
	const { container, render } = await mount({ status: null });
	const region = container.querySelector('[data-slot="provider-status"]');
	expect(region).not.toBeNull();
	expect(region?.textContent).toBe("");
	await render({ status: { kind: "ready", name: "Goose" } });
	expect(container.querySelector('[data-slot="provider-status"]')).toBe(region);
	expect(statusText(container)).toBe("Goose is ready to use.");
});

test("an empty list says so", async () => {
	const { container } = await mount({ rows: [], value: "" });
	expect(container.textContent).toContain("No options installed yet.");
});
