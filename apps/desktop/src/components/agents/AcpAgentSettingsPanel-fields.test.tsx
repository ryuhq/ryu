// "Agent launch", "Default mode" is stored in Core and applies to every turn
// that carries no pick of its own. Before this guard it saved a mode that skips
// permission prompts with no confirm, the one stored path to such a default.
// A pick now asks first, with the confirm the agent's Access picker uses, and a
// cancelled confirm leaves the draft as it was.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
Reflect.set(Element.prototype, "getAnimations", () => []);

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Imported after happy-dom is registered, so the dialog primitives see a
// document. A static import is hoisted above the registration and the confirm
// then never mounts.
const { FullAccessSelectionProvider } = await import(
	"@ryu/blocks/composer/full-access-warning.tsx"
);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { GuardedChoiceSelect } = await import(
	"./AcpAgentSettingsPanel-fields.tsx"
);

const MODES = [
	{ id: "default", name: "Ask before edits" },
	{ id: "plan", name: "Plan" },
	{ id: "bypassPermissions", name: "Bypass permissions" },
];

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let picked: string[];

beforeEach(async () => {
	picked = [];
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root.render(
			<FullAccessSelectionProvider>
				<GuardedChoiceSelect
					ariaLabel="Default mode"
					choices={MODES}
					disabled={false}
					onChange={(value) => picked.push(value)}
					sectionLabel="Approval"
					value=""
				/>
			</FullAccessSelectionProvider>
		)
	);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

async function choose(value: string) {
	const select = container.querySelector<HTMLSelectElement>(
		'select[aria-label="Default mode"]'
	);
	if (!select) {
		throw new Error("the Default mode select did not render");
	}
	await act(async () => {
		select.value = value;
		select.dispatchEvent(new Event("change", { bubbles: true }));
	});
}

function button(name: string): HTMLButtonElement | undefined {
	return [...document.body.querySelectorAll("button")].find(
		(candidate) =>
			candidate.getAttribute("aria-label") === name ||
			candidate.textContent?.trim() === name
	);
}

function confirmIsOpen(): boolean {
	return (document.body.textContent ?? "").includes("Turn on Full Access?");
}

describe("Agent launch, Default mode", () => {
	test("an ordinary mode applies at once, with no confirm", async () => {
		await choose("plan");
		expect(picked).toEqual(["plan"]);
		expect(confirmIsOpen()).toBe(false);
	});

	test("the agent default applies at once", async () => {
		await choose("");
		expect(picked).toEqual([""]);
		expect(confirmIsOpen()).toBe(false);
	});

	test("a mode that skips permission prompts asks first and applies on confirm", async () => {
		await choose("bypassPermissions");
		expect(picked).toEqual([]);
		expect(confirmIsOpen()).toBe(true);

		const confirm = button("Confirm Bypass permissions full access");
		expect(confirm).toBeDefined();
		await act(async () => confirm?.click());
		expect(picked).toEqual(["bypassPermissions"]);
	});

	test("a cancelled confirm leaves the draft as it was", async () => {
		await choose("bypassPermissions");
		expect(confirmIsOpen()).toBe(true);
		const cancel = button("Cancel");
		expect(cancel).toBeDefined();
		await act(async () => cancel?.click());
		expect(picked).toEqual([]);
	});
});

describe("the Agent launch panel", () => {
	const source = readFileSync(
		fileURLToPath(new URL("./AcpAgentSettingsPanel.tsx", import.meta.url)),
		"utf8"
	);

	test("routes Default mode and every default option through the confirm", () => {
		expect(source).toContain("<FullAccessSelectionProvider>");
		const guarded = source.match(/<GuardedChoiceSelect\b/g) ?? [];
		expect(guarded.length).toBe(2);
		const mode = source.slice(
			source.indexOf('ariaLabel="Default mode"'),
			source.indexOf('title="Default mode"')
		);
		expect(mode).toContain('sectionLabel="Approval"');
		const before = source.slice(0, source.indexOf('ariaLabel="Default mode"'));
		expect(before.lastIndexOf("<GuardedChoiceSelect")).toBeGreaterThan(
			before.lastIndexOf("<ChoiceSelect")
		);
	});
});
