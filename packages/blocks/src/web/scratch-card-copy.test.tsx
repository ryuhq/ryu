import { afterAll, afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";

const registeredDom = globalThis.document === undefined;
if (registeredDom) {
	GlobalRegistrator.register({ url: "https://ryu.test/" });
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { default: ScratchCard } = await import("./scratch-card.tsx");

let mounted: { container: HTMLElement; root: Root } | undefined;
const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

afterEach(async () => {
	if (realClipboard) {
		Object.defineProperty(navigator, "clipboard", realClipboard);
	} else {
		Reflect.deleteProperty(navigator, "clipboard");
	}
	if (mounted) {
		const { container, root } = mounted;
		await act(async () => {
			root.unmount();
		});
		container.remove();
		mounted = undefined;
	}
});
afterAll(async () => {
	if (registeredDom) {
		await GlobalRegistrator.unregister();
	}
});

function button(container: HTMLElement, text: string): HTMLButtonElement {
	const found = [...container.querySelectorAll("button")].find((candidate) =>
		candidate.textContent?.includes(text)
	);
	if (!found) {
		throw new Error(`No button with "${text}"`);
	}
	return found;
}

async function waitForText(text: string): Promise<void> {
	const deadline = Date.now() + 5000;
	while (!document.body.textContent?.includes(text)) {
		if (Date.now() > deadline) {
			throw new Error(`"${text}" never appeared`);
		}
		await act(async () => {
			await new Promise((wake) => setTimeout(wake, 20));
		});
	}
}

test("a refused clipboard write shows an error toast instead of nothing", async () => {
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: { writeText: () => Promise.reject(new Error("denied")) },
	});
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted = { container, root };
	await act(async () => {
		root.render(
			<>
				<ScratchCard code="RYU10" discountLabel="10%" />
				<Toaster />
			</>
		);
	});
	await act(async () => {
		button(container, "Reveal code").click();
	});
	await act(async () => {
		button(container, "Copy RYU10").click();
	});
	await waitForText("Couldn't copy the code");
	expect(button(container, "Copy RYU10")).toBeTruthy();
});
