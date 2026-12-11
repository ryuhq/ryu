import { afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ComposerModelTrigger } = await import(
	"@/components/agent-elements/input/composer-model-trigger.tsx"
);

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

function trigger(): HTMLButtonElement {
	const button = container.querySelector("button");
	if (!button) {
		throw new Error("ComposerModelTrigger rendered no button");
	}
	return button;
}

test("shows the model name as the label and the tooltip", async () => {
	await act(async () => {
		root.render(<ComposerModelTrigger modelName="Claude Opus" />);
	});
	const button = trigger();
	expect(button.type).toBe("button");
	expect(button.title).toBe("Claude Opus");
	expect(
		button.querySelector(".composer-model-name")?.textContent?.trim()
	).toBe("Claude Opus");
	expect(button.getAttribute("aria-label")).toBeTruthy();
	// The CPU glyph is decorative; the container query swaps it in when narrow.
	expect(
		button.querySelector(".composer-model-icon")?.getAttribute("aria-hidden")
	).toBe("true");
});

test("uses the composer's 28px control height and the 13px type token", async () => {
	await act(async () => {
		root.render(<ComposerModelTrigger modelName="GPT" />);
	});
	const classes = trigger().className.split(/\s+/);
	expect(classes).toContain("h-7");
	expect(classes).toContain("rounded-lg");
	expect(classes).toContain("text-detail");
	expect(classes.some((name) => /^text-\[\d+px\]$/.test(name))).toBe(false);
});

test("calls onClick when pressed", async () => {
	let clicks = 0;
	await act(async () => {
		root.render(
			<ComposerModelTrigger
				modelName="GPT"
				onClick={() => {
					clicks++;
				}}
			/>
		);
	});
	await act(async () => {
		trigger().click();
	});
	expect(clicks).toBe(1);
});
