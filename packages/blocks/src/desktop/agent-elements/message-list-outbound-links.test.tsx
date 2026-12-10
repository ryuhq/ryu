// The real MessageList, mounted, with a reply that links, cites a source and
// lists it. An agent's external links open with Ryu's source tag; the reply's
// stored text, what "Copy message" copies, the visible link text, the favicon
// request and the person's own message all stay untagged.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { UIMessage } from "ai";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

if (typeof document === "undefined") {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
Reflect.set(Element.prototype, "getAnimations", () => []);
const { MessageList } = await import("./message-list.tsx");
const { ChatDisplayPrefsProvider } = await import("./chat-display-prefs.tsx");
const { preloadMarkdown } = await import("./markdown.tsx");
const { OutboundLinkTagging } = await import("./outbound-link-tagging.ts");
// The renderer is a lazy chunk; load it so the reply renders at once.
await preloadMarkdown();
afterAll(async () => {
	await GlobalRegistrator.unregister();
});

const TAG = "utm_source=ryuhq.com";
const USER_TEXT = "Compare with [my notes](https://example.net/mine?v=1).";
const REPLY_TEXT = [
	"Read [the guide](https://example.com/guide?page=2#intro) [1].",
	"The raw file is at https://example.org/raw.txt and the docs are at",
	"[Ryu docs](https://docs.ryuhq.com/docs/chat).",
].join("\n");

function conversation(): UIMessage[] {
	return [
		{ id: "u1", parts: [{ text: USER_TEXT, type: "text" }], role: "user" },
		{
			id: "a1",
			parts: [
				{
					input: { url: "https://example.com/post?id=7" },
					output: { summary: "A post.", title: "The post" },
					state: "output-available",
					toolCallId: "fetch-1",
					type: "tool-WebFetch",
				},
				{ text: REPLY_TEXT, type: "text" },
			],
			role: "assistant",
		},
	] as UIMessage[];
}

let mounted: { container: HTMLElement; root: Root } | null = null;
afterEach(() => {
	if (mounted) {
		act(() => mounted?.root.unmount());
		mounted.container.remove();
		mounted = null;
	}
});

async function mount(
	messages: UIMessage[],
	extra: Partial<React.ComponentProps<typeof MessageList>> = {},
	tagging = true
): Promise<HTMLElement> {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted = { container, root };
	await act(async () => {
		root.render(
			<OutboundLinkTagging.Provider value={tagging}>
				<ChatDisplayPrefsProvider value={{}}>
					<MessageList messages={messages} status="ready" {...extra} />
				</ChatDisplayPrefsProvider>
			</OutboundLinkTagging.Provider>
		);
	});
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 50));
	});
	return container;
}

const anchors = (container: HTMLElement) => [
	...container.querySelectorAll<HTMLAnchorElement>("a[href]"),
];
const hrefs = (container: HTMLElement) =>
	anchors(container).map((anchor) => anchor.getAttribute("href") ?? "");
function linkWithText(container: HTMLElement, text: string) {
	const anchor = anchors(container).find((a) => a.textContent === text);
	if (!anchor) {
		throw new Error(`no link with the text ${text}`);
	}
	return anchor;
}

/** Click, and stop the click above React's root so the test DOM never
 * follows a link to a real site. */
async function click(element: Element): Promise<void> {
	const guard = (event: Event) => event.preventDefault();
	document.addEventListener("click", guard);
	await act(async () => {
		element.dispatchEvent(
			new MouseEvent("click", { bubbles: true, cancelable: true })
		);
	});
	document.removeEventListener("click", guard);
}

describe("external links of an agent's reply", () => {
	test("a markdown link and a bare address open with the tag; the text stays", async () => {
		const container = await mount(conversation());
		expect(linkWithText(container, "the guide").getAttribute("href")).toBe(
			`https://example.com/guide?page=2&${TAG}#intro`
		);
		const bare = linkWithText(container, "https://example.org/raw.txt");
		expect(bare.getAttribute("href")).toBe(
			`https://example.org/raw.txt?${TAG}`
		);
		// No tag is ever shown as text.
		expect(container.textContent).not.toContain("utm_source");
	});

	test("a link to Ryu's own site is left as written", async () => {
		const container = await mount(conversation());
		expect(linkWithText(container, "Ryu docs").getAttribute("href")).toBe(
			"https://docs.ryuhq.com/docs/chat"
		);
	});

	test("the citation mark and the source list open the source with the tag", async () => {
		const container = await mount(conversation());
		const source = hrefs(container).filter((href) =>
			href.startsWith("https://example.com/post")
		);
		// The inline [1] chip and the row of the source list under the reply.
		expect(source.length).toBeGreaterThanOrEqual(2);
		for (const href of source) {
			expect(href).toBe(`https://example.com/post?id=7&${TAG}`);
		}
	});

	test("the favicon of a source is asked without the tag", async () => {
		const container = await mount(conversation());
		const images = [...container.querySelectorAll("img")].map(
			(image) => image.getAttribute("src") ?? ""
		);
		expect(images).toContain("https://example.com/favicon.ico");
		for (const src of images) {
			expect(src).not.toContain("utm_source");
		}
	});

	test("the person's own message keeps its link untagged", async () => {
		const container = await mount(conversation());
		expect(linkWithText(container, "my notes").getAttribute("href")).toBe(
			"https://example.net/mine?v=1"
		);
	});

	test("a click hands the host the tagged address and the agent's own", async () => {
		const calls: unknown[][] = [];
		const container = await mount(conversation(), {
			onOpenLink: (...args: unknown[]) => {
				calls.push(args);
			},
		});
		await click(linkWithText(container, "the guide"));
		await click(linkWithText(container, "my notes"));
		expect(calls).toEqual([
			[
				`https://example.com/guide?page=2&${TAG}#intro`,
				"https://example.com/guide?page=2#intro",
			],
			["https://example.net/mine?v=1", "https://example.net/mine?v=1"],
		]);
	});

	test("no 'Open external link?' dialog stands between the link and the address", async () => {
		const container = await mount(conversation());
		await click(linkWithText(container, "the guide"));
		expect(document.body.textContent).not.toContain("Open external link?");
		expect(document.querySelector('[role="alertdialog"]')).toBeNull();
		expect(document.querySelector('[role="dialog"]')).toBeNull();
		expect(container.querySelector("a")).not.toBeNull();
	});
});

describe("a chat that switched tagging off", () => {
	test("opens every link of the reply as the agent wrote it", async () => {
		const calls: unknown[][] = [];
		const container = await mount(
			conversation(),
			{
				onOpenLink: (...args: unknown[]) => {
					calls.push(args);
				},
			},
			false
		);
		expect(linkWithText(container, "the guide").getAttribute("href")).toBe(
			"https://example.com/guide?page=2#intro"
		);
		// The markdown links, the bare address, the [1] chip and the source row.
		expect(hrefs(container).length).toBeGreaterThanOrEqual(5);
		for (const href of hrefs(container)) {
			expect(href).not.toContain("utm_source");
		}
		await click(linkWithText(container, "the guide"));
		expect(calls).toEqual([
			[
				"https://example.com/guide?page=2#intro",
				"https://example.com/guide?page=2#intro",
			],
		]);
	});
});

describe("what stays the agent's own text", () => {
	test("the stored message is not changed by rendering it", async () => {
		const messages = conversation();
		const before = JSON.stringify(messages);
		await mount(messages);
		expect(JSON.stringify(messages)).toBe(before);
		expect(before).not.toContain("utm_source");
	});

	test("'Copy message' copies the reply as the agent wrote it", async () => {
		const copied: string[] = [];
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				writeText: (text: string) => {
					copied.push(text);
					return Promise.resolve();
				},
			},
		});
		const container = await mount(conversation());
		const buttons = [
			...container.querySelectorAll('button[aria-label="Copy message"]'),
		];
		expect(buttons.length).toBeGreaterThan(0);
		for (const button of buttons) {
			await click(button);
		}
		expect(copied).toContain(REPLY_TEXT);
		for (const text of copied) {
			expect(text).not.toContain("utm_source");
		}
	});
});
