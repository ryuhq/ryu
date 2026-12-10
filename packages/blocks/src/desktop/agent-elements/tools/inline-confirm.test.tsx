import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";

const registeredDom = globalThis.document === undefined;
if (registeredDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
afterAll(async () => {
	if (registeredDom) {
		await GlobalRegistrator.unregister();
	}
});

const { InlineConfirm } = await import("./inline-confirm.tsx");

const QUESTION = "Run Morning briefing now? A run can't be undone.";

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
	act(() => root?.unmount());
	host?.remove();
	root = null;
	host = null;
});

interface Answers {
	cancelled: number;
	confirmed: number;
}

/** A card that asks: its own button, and the row while `open`. */
function Asker({
	answers,
	destructive,
	open,
}: {
	answers: Answers;
	destructive?: boolean;
	open: boolean;
}) {
	const asker = useRef<HTMLButtonElement>(null);
	return (
		<div>
			<button ref={asker} type="button">
				Ask
			</button>
			{open ? (
				<InlineConfirm
					confirmLabel="Run now"
					destructive={destructive}
					onCancel={() => {
						answers.cancelled += 1;
					}}
					onConfirm={() => {
						answers.confirmed += 1;
					}}
					question={QUESTION}
					returnFocusTo={asker}
				/>
			) : null}
		</div>
	);
}

async function show(node: React.ReactNode): Promise<HTMLElement> {
	if (!(root && host)) {
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
	}
	await act(async () => {
		root?.render(node);
		await Promise.resolve();
	});
	return host;
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
	const match = [...container.querySelectorAll("button")].find(
		(element) => element.textContent?.trim() === label
	);
	if (!match) {
		throw new Error(`no button "${label}"`);
	}
	return match;
}

/** A click as the browser sends it: `detail` counts the clicks of a fast run
 *  on one spot, and is 0 when the keyboard pressed the button. */
async function click(target: HTMLElement, detail: number) {
	await act(async () => {
		target.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
		await Promise.resolve();
	});
}

async function press(target: HTMLElement, key: string) {
	await act(async () => {
		target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));
		await Promise.resolve();
	});
}

describe("InlineConfirm", () => {
	test("shows the question, then Cancel, then the button that goes on", async () => {
		const answers = { cancelled: 0, confirmed: 0 };
		const container = await show(<Asker answers={answers} open />);
		const question = container.querySelector<HTMLElement>(
			'[data-testid="inline-confirm-question"]'
		);
		expect(question?.textContent).toBe(QUESTION);
		const row = container.querySelector('[data-testid="inline-confirm"]');
		expect(
			[...(row?.querySelectorAll("button") ?? [])].map((element) =>
				element.textContent?.trim()
			)
		).toEqual(["Cancel", "Run now"]);
		// Both buttons are described by the question they answer.
		expect(question?.id).toBeTruthy();
		for (const label of ["Cancel", "Run now"]) {
			expect(button(container, label).getAttribute("aria-describedby")).toBe(
				question?.id ?? null
			);
		}
		expect(answers).toEqual({ cancelled: 0, confirmed: 0 });
	});

	test("the page translator leaves the question alone", async () => {
		const container = await show(
			<Asker answers={{ cancelled: 0, confirmed: 0 }} open />
		);
		expect(
			container
				.querySelector('[data-testid="inline-confirm-question"]')
				?.getAttribute("data-ryu-i18n")
		).toBe("off");
	});

	test("the keyboard starts on Cancel", async () => {
		const container = await show(
			<Asker answers={{ cancelled: 0, confirmed: 0 }} open />
		);
		expect(document.activeElement).toBe(button(container, "Cancel"));
	});

	test("Cancel cancels and goes on with nothing", async () => {
		const answers = { cancelled: 0, confirmed: 0 };
		const container = await show(<Asker answers={answers} open />);
		await click(button(container, "Cancel"), 1);
		expect(answers).toEqual({ cancelled: 1, confirmed: 0 });
	});

	test("Escape on either button cancels and stops there", async () => {
		const answers = { cancelled: 0, confirmed: 0 };
		const container = await show(<Asker answers={answers} open />);
		const heard: string[] = [];
		const listen = (event: Event) => {
			heard.push((event as KeyboardEvent).key);
		};
		document.addEventListener("keydown", listen);
		try {
			await press(button(container, "Cancel"), "Escape");
			await press(button(container, "Run now"), "Escape");
			expect(answers).toEqual({ cancelled: 2, confirmed: 0 });
			// Another key answers nothing and travels on as usual.
			await press(button(container, "Run now"), "a");
			expect(answers).toEqual({ cancelled: 2, confirmed: 0 });
			expect(heard).toEqual(["a"]);
		} finally {
			document.removeEventListener("keydown", listen);
		}
	});

	test("the keyboard and a single click go on", async () => {
		const answers = { cancelled: 0, confirmed: 0 };
		const container = await show(<Asker answers={answers} open />);
		await click(button(container, "Run now"), 0);
		await click(button(container, "Run now"), 1);
		expect(answers).toEqual({ cancelled: 0, confirmed: 2 });
	});

	test("the later clicks of a double or triple click do not go on", async () => {
		const answers = { cancelled: 0, confirmed: 0 };
		const container = await show(<Asker answers={answers} open />);
		await click(button(container, "Run now"), 2);
		await click(button(container, "Run now"), 3);
		expect(answers).toEqual({ cancelled: 0, confirmed: 0 });
		// The row is still there to be answered.
		expect(
			container.querySelector('[data-testid="inline-confirm-question"]')
		).not.toBeNull();
	});

	test("when the row goes, the keyboard is back on the button that asked", async () => {
		const answers = { cancelled: 0, confirmed: 0 };
		const container = await show(<Asker answers={answers} open />);
		expect(document.activeElement).toBe(button(container, "Cancel"));
		await show(<Asker answers={answers} open={false} />);
		expect(
			container.querySelector('[data-testid="inline-confirm"]')
		).toBeNull();
		expect(document.activeElement).toBe(button(container, "Ask"));
	});

	test("a destructive question keeps the same row and order", async () => {
		const container = await show(
			<Asker answers={{ cancelled: 0, confirmed: 0 }} destructive open />
		);
		const row = container.querySelector('[data-testid="inline-confirm"]');
		expect(
			[...(row?.querySelectorAll("button") ?? [])].map((element) =>
				element.textContent?.trim()
			)
		).toEqual(["Cancel", "Run now"]);
		expect(document.activeElement).toBe(button(container, "Cancel"));
	});
});
