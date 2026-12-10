import { afterAll, afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { I18nProvider } from "@ryu/i18n/react";
import type { Value } from "platejs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// The code block's copy button may only show its "copied" check after the
// clipboard accepted the text; a refused write keeps the copy icon.
const ownsDom = typeof document === "undefined";
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const { registerLiteralCatalogLoader } = await import("@ryu/i18n/core");
const { Plate, PlateContent, usePlateEditor } = await import("platejs/react");
const { CodeBlockKit } = await import("../plugins/code-block-kit.tsx");

const originalClipboard = Object.getOwnPropertyDescriptor(
	navigator,
	"clipboard"
);

const settle = () =>
	act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 20));
	});

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
	registerLiteralCatalogLoader(null);
	await cleanup?.();
	cleanup = undefined;
	if (originalClipboard) {
		Object.defineProperty(navigator, "clipboard", originalClipboard);
	} else {
		Reflect.deleteProperty(navigator, "clipboard");
	}
});
afterAll(async () => {
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

const value: Value = [
	{
		type: "code_block",
		lang: "plaintext",
		children: [{ type: "code_line", children: [{ text: "ls -la" }] }],
	},
];

function CodeEditor() {
	const editor = usePlateEditor({ plugins: CodeBlockKit, value });
	return (
		<Plate editor={editor}>
			<PlateContent />
		</Plate>
	);
}

function stubClipboard(writeText: (text: string) => Promise<void>): void {
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: { writeText },
	});
}

async function mount(): Promise<HTMLElement> {
	registerLiteralCatalogLoader(() => ({}));
	const container = document.createElement("div");
	document.body.append(container);
	const root: Root = createRoot(container);
	cleanup = async () => {
		await act(async () => {
			root.unmount();
		});
		container.remove();
	};
	await act(async () => {
		root.render(
			<I18nProvider initialLocale="en" initialPackId={null}>
				<CodeEditor />
			</I18nProvider>
		);
	});
	await settle();
	return container;
}

function copyButton(container: HTMLElement): HTMLButtonElement {
	const button = Array.from(container.querySelectorAll("button")).find(
		(candidate) =>
			candidate.querySelector(".sr-only")?.textContent?.trim() === "Copy"
	);
	if (!button) {
		throw new Error("copy button not rendered");
	}
	return button;
}

function iconClass(button: HTMLButtonElement): string {
	return button.querySelector("svg")?.getAttribute("class") ?? "";
}

async function clickCopy(container: HTMLElement): Promise<HTMLButtonElement> {
	const button = copyButton(container);
	await act(async () => {
		button.click();
	});
	await settle();
	return copyButton(container);
}

test("a refused clipboard write keeps the copy icon", async () => {
	stubClipboard(() => Promise.reject(new Error("NotAllowedError")));
	const container = await mount();
	const before = iconClass(copyButton(container));

	const after = await clickCopy(container);

	expect(iconClass(after)).toBe(before);
});

test("an accepted clipboard write shows the copied check", async () => {
	const written: string[] = [];
	stubClipboard((text) => {
		written.push(text);
		return Promise.resolve();
	});
	const container = await mount();
	const before = iconClass(copyButton(container));

	const after = await clickCopy(container);

	expect(written).toEqual(["ls -la"]);
	expect(iconClass(after)).not.toBe(before);
});
