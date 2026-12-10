import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// "Report a bug…" copies page context to the clipboard and then tells the
// person to paste it into the feedback form. When the clipboard refuses the
// copy, the toast must not claim the context is on the clipboard.
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// No screenshot in this run, so the report takes the text-only path.
mock.module("html2canvas-pro", () => ({
	default: () => Promise.reject(new Error("no canvas in this test")),
}));

const opened: string[] = [];
Reflect.set(window, "__TAURI_INTERNALS__", {
	invoke: (command: string, args: { url?: string } | undefined) => {
		if (command === "open_external" && args?.url) {
			opened.push(args.url);
		}
		return Promise.resolve(undefined);
	},
	transformCallback: () => 0,
});
const clipboardWrites: string[] = [];
Object.defineProperty(navigator, "clipboard", {
	configurable: true,
	value: {
		write: () => Promise.reject(new Error("clipboard denied")),
		writeText: (value: string) => {
			clipboardWrites.push(value);
			return Promise.reject(new Error("clipboard denied"));
		},
	},
});

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { GlobalContextMenu } = await import("./GlobalContextMenu.tsx");

let root: ReturnType<typeof createRoot> | null = null;

function text(): string {
	return (document.body.textContent ?? "").replace(/\s+/g, " ");
}

async function until(predicate: () => boolean, label: string): Promise<void> {
	const deadline = Date.now() + 5000;
	while (!predicate()) {
		if (Date.now() >= deadline) {
			throw new Error(`${label} did not settle: ${text()}`);
		}
		await act(async () => {
			await Bun.sleep(5);
		});
	}
}

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	await act(async () => sileo.clear());
	document.body.replaceChildren();
});

afterAll(() => {
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});

test("a refused clipboard copy is said in the Report a bug toast instead of claiming success", async () => {
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				<GlobalContextMenu>
					<div data-testid="page">Page body</div>
				</GlobalContextMenu>
				<Toaster position="bottom-right" />
			</>
		)
	);
	await act(async () => {
		document
			.querySelector('[data-testid="page"]')
			?.dispatchEvent(
				new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
			);
	});
	const item = [
		...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
	].find((candidate) => candidate.textContent?.includes("Report a bug"));
	if (!item) {
		throw new Error(`Missing Report a bug item: ${text()}`);
	}

	await act(async () => item.click());
	await until(
		() => text().includes("Couldn't copy the page context"),
		"honest Report a bug toast"
	);
	expect(text()).not.toContain("Page context is on the clipboard");
	expect(clipboardWrites).toHaveLength(1);
	expect(clipboardWrites[0]).toStartWith("Ryu bug report context");
	expect(opened).toEqual(["https://ryuhq.userjot.com/"]);
});
