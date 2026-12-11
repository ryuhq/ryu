import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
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

const { ShoppingTool } = await import("./shopping-tool.tsx");

const SONY = {
	availability: "in_stock",
	currency: "SGD",
	name: "Sony WH-1000XM6",
	note: "Best noise cancelling of the three.",
	price: "349.90",
	rating: 4.6,
	review_count: 1280,
	store: "Example Audio",
	url: "https://shop.exampleaudio.com/products/wh-1000xm6",
};
const BOSE = {
	availability: "out_of_stock",
	name: "Bose QC Ultra",
	store: "Sound Corner",
	url: "https://www.soundcorner.com.sg/p/qc-ultra",
};
const LIST = {
	items: [SONY, BOSE],
	recommended: 1,
	summary: "Two options that ship to Singapore.",
	title: "Headphones under SGD 400",
};

async function mount(node: React.ReactNode) {
	const container = document.createElement("div");
	document.body.append(container);
	const root: Root = createRoot(container);
	await act(async () => root.render(node));
	return {
		container,
		async unmount() {
			await act(async () => root.unmount());
			container.remove();
		},
	};
}

let callSeq = 0;
function nextCallId() {
	callSeq += 1;
	return `shortlist-call-${callSeq}`;
}

async function mountTool(
	input: unknown,
	options: {
		onFollowUp?: (text: string) => void | Promise<void>;
		state?: string;
		toolCallId?: string;
	} = {}
) {
	const part = {
		input,
		state: options.state ?? "output-available",
		toolCallId: options.toolCallId ?? nextCallId(),
	};
	return await mount(
		<ShoppingTool onFollowUp={options.onFollowUp} part={part} />
	);
}

function card(container: HTMLElement) {
	return container.querySelector('[data-testid="shopping-shortlist-card"]');
}

function buttonByText(container: HTMLElement, text: string) {
	return [...container.querySelectorAll("button")].find((button) =>
		button.textContent?.trim().startsWith(text)
	);
}

function checkboxes(container: HTMLElement) {
	return [...container.querySelectorAll<HTMLElement>('[role="checkbox"]')];
}

async function click(element: HTMLElement | null | undefined) {
	expect(element).toBeTruthy();
	await act(async () => element?.click());
}

beforeEach(() => {
	globalThis.localStorage?.clear();
});

describe("shopping shortlist card", () => {
	test("shows every option with its price, store and real host", async () => {
		const view = await mountTool(LIST, { onFollowUp: () => undefined });
		try {
			const section = card(view.container);
			expect(section?.getAttribute("data-state")).toBe("open");
			expect(section?.getAttribute("aria-label")).toBe(
				"Headphones under SGD 400"
			);
			const text = section?.textContent ?? "";
			expect(text).toContain("You open the store and pay there.");
			expect(text).toContain("Two options that ship to Singapore.");
			const rows = view.container.querySelectorAll(
				'[data-testid="shortlist-option"]'
			);
			expect(rows).toHaveLength(2);
			expect(rows[0]?.textContent).toContain("Sony WH-1000XM6");
			expect(rows[0]?.textContent).toContain("Recommended");
			expect(rows[0]?.textContent).toContain("In stock");
			expect(rows[0]?.textContent).toContain("Example Audio");
			expect(rows[1]?.textContent).not.toContain("Recommended");
			expect(rows[1]?.textContent).toContain("Out of stock");
			expect(rows[1]?.textContent).toContain("See the price at the store");
			const price = rows[0]?.querySelector('[data-testid="shortlist-price"]');
			expect(price?.textContent).toContain("SGD");
			expect(price?.textContent).toContain("349.90");
			const hosts = [
				...view.container.querySelectorAll('[data-testid="shortlist-host"]'),
			].map((node) => node.textContent);
			expect(hosts).toEqual([
				"shop.exampleaudio.com",
				"www.soundcorner.com.sg",
			]);
		} finally {
			await view.unmount();
		}
	});

	test("the only way to the store is a plain link in a new window", async () => {
		const view = await mountTool(LIST, { onFollowUp: () => undefined });
		try {
			const links = [
				...view.container.querySelectorAll<HTMLAnchorElement>(
					'[data-testid="shortlist-open-store"]'
				),
			];
			expect(links.map((link) => link.getAttribute("href"))).toEqual([
				SONY.url,
				BOSE.url,
			]);
			for (const link of links) {
				expect(link.getAttribute("target")).toBe("_blank");
				expect(link.getAttribute("rel")).toBe("noopener noreferrer");
				expect(link.textContent).toContain("Open store");
			}
			// No button on the card buys, pays or checks out.
			const labels = [...view.container.querySelectorAll("button")].map(
				(button) => button.textContent?.trim()
			);
			expect(labels).toEqual(["None of these", "Send my choice"]);
		} finally {
			await view.unmount();
		}
	});

	test("the ticked options go back as fixed wording with positions", async () => {
		const sent: string[] = [];
		const view = await mountTool(LIST, {
			onFollowUp: (text) => {
				sent.push(text);
			},
			toolCallId: "shortlist-remembered",
		});
		try {
			const send = buttonByText(view.container, "Send my choice");
			expect(send?.disabled).toBe(true);
			await click(checkboxes(view.container)[1]);
			expect(buttonByText(view.container, "Send my choice")?.disabled).toBe(
				false
			);
			await click(buttonByText(view.container, "Send my choice"));
			expect(sent).toEqual([
				"I pick these positions from the shortlist: 2. I will open the store and pay there myself. Do not buy anything for me.",
			]);
			// Nothing a web page wrote is repeated in the user's message.
			expect(sent[0]).not.toContain("Bose");
			expect(sent[0]).not.toContain("soundcorner");
			expect(card(view.container)?.getAttribute("data-state")).toBe("chosen");
			expect(checkboxes(view.container)).toHaveLength(0);
			expect(buttonByText(view.container, "Send my choice")).toBeUndefined();
			expect(card(view.container)?.textContent).toContain(
				"You chose 1 option."
			);
			// The links stay, so the user can still open the store.
			expect(
				view.container.querySelectorAll('[data-testid="shortlist-open-store"]')
			).toHaveLength(2);
		} finally {
			await view.unmount();
		}
		// A reopened conversation shows the closed card and does not ask again.
		const reopened = await mountTool(LIST, {
			onFollowUp: () => undefined,
			toolCallId: "shortlist-remembered",
		});
		try {
			expect(card(reopened.container)?.getAttribute("data-state")).toBe(
				"chosen"
			);
			expect(checkboxes(reopened.container)).toHaveLength(0);
		} finally {
			await reopened.unmount();
		}
	});

	test("none of these closes the card and says so", async () => {
		const sent: string[] = [];
		const view = await mountTool(LIST, {
			onFollowUp: (text) => {
				sent.push(text);
			},
		});
		try {
			await click(buttonByText(view.container, "None of these"));
			expect(sent).toEqual(["None of these options fit. Do not buy anything."]);
			expect(card(view.container)?.getAttribute("data-state")).toBe("none");
			expect(card(view.container)?.textContent).toContain(
				"You chose none of these. Nothing was bought."
			);
		} finally {
			await view.unmount();
		}
	});

	test("a failed delivery keeps a retry and remembers nothing", async () => {
		let attempts = 0;
		const view = await mountTool(LIST, {
			onFollowUp: () => {
				attempts += 1;
				return attempts === 1
					? Promise.reject(new Error("offline"))
					: Promise.resolve();
			},
			toolCallId: "shortlist-retry",
		});
		try {
			await click(buttonByText(view.container, "None of these"));
			expect(view.container.querySelector('[role="alert"]')).not.toBeNull();
			expect(
				globalThis.localStorage?.getItem(
					"ryu.shopping-shortlist:shortlist-retry"
				)
			).toBeNull();
			await click(buttonByText(view.container, "Send again"));
			expect(attempts).toBe(2);
			expect(view.container.querySelector('[role="alert"]')).toBeNull();
			expect(card(view.container)?.getAttribute("data-state")).toBe("none");
		} finally {
			await view.unmount();
		}
	});

	test("without a follow-up channel the card is read-only", async () => {
		const view = await mountTool(LIST);
		try {
			expect(card(view.container)).not.toBeNull();
			expect(checkboxes(view.container)).toHaveLength(0);
			expect(view.container.querySelectorAll("button")).toHaveLength(0);
			expect(
				view.container.querySelectorAll('[data-testid="shortlist-open-store"]')
			).toHaveLength(2);
		} finally {
			await view.unmount();
		}
	});

	test("a call Core refused never shows a card or a link", async () => {
		const view = await mountTool(LIST, {
			onFollowUp: () => undefined,
			state: "output-error",
		});
		try {
			expect(card(view.container)).toBeNull();
			expect(view.container.querySelector("a")).toBeNull();
		} finally {
			await view.unmount();
		}
	});

	test("a link that is not a public https page never shows a card", async () => {
		for (const url of [
			"http://shop.exampleaudio.com/p/1",
			"javascript:alert(1)",
			"https://192.168.1.10/pay",
			"https://user:secret@shop.exampleaudio.com/p/1",
		]) {
			const view = await mountTool(
				{ ...LIST, items: [SONY, { ...BOSE, url }] },
				{ onFollowUp: () => undefined }
			);
			try {
				expect(card(view.container)).toBeNull();
				expect(view.container.querySelector("a")).toBeNull();
			} finally {
				await view.unmount();
			}
		}
	});

	test("while the call streams there is only a quiet row", async () => {
		const view = await mountTool(
			{ title: "Headph" },
			{ onFollowUp: () => undefined, state: "input-streaming" }
		);
		try {
			expect(card(view.container)).toBeNull();
			expect(view.container.textContent).toContain(
				"Putting together a shortlist"
			);
		} finally {
			await view.unmount();
		}
	});
});
