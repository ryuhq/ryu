// The link of a Markdown block: for an agent's text the address that opens
// carries Ryu's source tag, on the `href` and in the `onOpenLink` call alike,
// while the hover preview (a request the app makes itself) asks for the
// agent's own address.

import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ReactElement, ReactNode } from "react";
import type { Root } from "react-dom/client";

const ownsDom = typeof document === "undefined";
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// The preview card is stood in for by a marker that records the address it
// would fetch, so the test reads it without hovering.
mock.module("./link-preview.tsx", () => ({
	LinkPreview: ({
		children,
		target,
	}: {
		children: ReactElement;
		target: { kind: string; value: string };
	}) => (
		<span data-preview-kind={target.kind} data-preview-target={target.value}>
			{children}
		</span>
	),
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MarkdownExternalLink } = await import("./markdown-external-link.tsx");
const { OutboundLinkTagging } = await import("./outbound-link-tagging.ts");

const ORIGINAL = "https://example.com/guide?page=2#intro";
const TAGGED = "https://example.com/guide?page=2&utm_source=ryuhq.com#intro";

let mounted: { container: HTMLElement; root: Root } | undefined;
afterEach(async () => {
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
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

async function render(node: ReactNode): Promise<HTMLElement> {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted = { container, root };
	await act(async () => {
		root.render(node);
	});
	return container;
}

function anchorIn(container: HTMLElement): HTMLAnchorElement {
	const anchor = container.querySelector("a");
	if (!anchor) {
		throw new Error("no link rendered");
	}
	return anchor;
}

/**
 * Click the link and answer whether the component stopped the browser's own
 * navigation. A listener above React's root reads that, then stops the click
 * itself, so the test DOM never follows a link to a real site.
 */
async function click(anchor: HTMLAnchorElement): Promise<boolean> {
	let stoppedByComponent = false;
	const guard = (event: Event) => {
		stoppedByComponent = event.defaultPrevented;
		event.preventDefault();
	};
	document.addEventListener("click", guard);
	await act(async () => {
		anchor.dispatchEvent(
			new MouseEvent("click", { bubbles: true, cancelable: true })
		);
	});
	document.removeEventListener("click", guard);
	return stoppedByComponent;
}

test("an agent's link carries the tag on its href; the text stays", async () => {
	const container = await render(
		<MarkdownExternalLink anchorProps={{}} destination={ORIGINAL} tagOutbound>
			{ORIGINAL}
		</MarkdownExternalLink>
	);
	const anchor = anchorIn(container);
	expect(anchor.getAttribute("href")).toBe(TAGGED);
	expect(anchor.textContent).toBe(ORIGINAL);
	expect(anchor.getAttribute("target")).toBe("_blank");
	expect(anchor.getAttribute("rel")).toBe("noopener noreferrer");
});

test("the hover preview asks for the agent's own address, not the tagged one", async () => {
	const container = await render(
		<MarkdownExternalLink anchorProps={{}} destination={ORIGINAL} tagOutbound>
			guide
		</MarkdownExternalLink>
	);
	const preview = container.querySelector("[data-preview-target]");
	expect(preview?.getAttribute("data-preview-kind")).toBe("website");
	expect(preview?.getAttribute("data-preview-target")).toBe(ORIGINAL);
	expect(preview?.getAttribute("data-preview-target")).not.toContain("utm_");
});

test("a click hands the host the tagged address to open and the original", async () => {
	const calls: unknown[][] = [];
	const container = await render(
		<MarkdownExternalLink
			anchorProps={{}}
			destination={ORIGINAL}
			onOpenLink={(...args) => {
				calls.push(args);
			}}
			tagOutbound
		>
			guide
		</MarkdownExternalLink>
	);
	const anchor = anchorIn(container);
	expect(await click(anchor)).toBe(true);
	// What opens is exactly what the link shows as its address.
	expect(calls).toEqual([[TAGGED, ORIGINAL]]);
	expect(calls[0]?.[0]).toBe(anchor.getAttribute("href"));
});

test("without the switch nothing is tagged: href, click and preview", async () => {
	const calls: unknown[][] = [];
	const container = await render(
		<MarkdownExternalLink
			anchorProps={{}}
			destination={ORIGINAL}
			onOpenLink={(...args) => {
				calls.push(args);
			}}
		>
			mine
		</MarkdownExternalLink>
	);
	const anchor = anchorIn(container);
	expect(anchor.getAttribute("href")).toBe(ORIGINAL);
	await click(anchor);
	expect(calls).toEqual([[ORIGINAL, ORIGINAL]]);
	expect(
		container
			.querySelector("[data-preview-target]")
			?.getAttribute("data-preview-target")
	).toBe(ORIGINAL);
});

test("a chat that switched tagging off opens an agent's link as written", async () => {
	const calls: unknown[][] = [];
	const container = await render(
		<OutboundLinkTagging.Provider value={false}>
			<MarkdownExternalLink
				anchorProps={{}}
				destination={ORIGINAL}
				onOpenLink={(...args) => {
					calls.push(args);
				}}
				tagOutbound
			>
				guide
			</MarkdownExternalLink>
		</OutboundLinkTagging.Provider>
	);
	const anchor = anchorIn(container);
	expect(anchor.getAttribute("href")).toBe(ORIGINAL);
	await click(anchor);
	expect(calls).toEqual([[ORIGINAL, ORIGINAL]]);
});

test("without a host handler the link is a plain anchor to the tagged address", async () => {
	const container = await render(
		<MarkdownExternalLink anchorProps={{}} destination={ORIGINAL} tagOutbound>
			guide
		</MarkdownExternalLink>
	);
	const anchor = anchorIn(container);
	expect(await click(anchor)).toBe(false);
	expect(anchor.getAttribute("href")).toBe(TAGGED);
});

test.each([
	["a mail link", "mailto:ada@example.com?subject=hi"],
	["a link to Ryu's own site", "https://docs.ryuhq.com/docs/chat"],
	["a signed address", "https://files.example.org/f.pdf?X-Amz-Signature=ab"],
	["an address on this device", "http://localhost:7980/api/files/1"],
	["an in-app path", "/settings/privacy"],
	["an in-app anchor", "#section"],
])("%s of an agent is left as written", async (_name, destination) => {
	const calls: unknown[][] = [];
	const container = await render(
		<MarkdownExternalLink
			anchorProps={{}}
			destination={destination}
			onOpenLink={(...args) => {
				calls.push(args);
			}}
			tagOutbound
		>
			link
		</MarkdownExternalLink>
	);
	const anchor = anchorIn(container);
	expect(anchor.getAttribute("href")).toBe(destination);
	await click(anchor);
	// In-app paths and anchors never reach the host's opener.
	const external = /^(?:https?:|mailto:)/.test(destination);
	expect(calls).toEqual(external ? [[destination, destination]] : []);
});
