import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type {
	ArtifactHostValue,
	NativeArtifactObservation,
} from "@ryu/blocks/desktop/agent-elements/artifact-host-context.tsx";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";

// Both cards that read a created artifact's text (the inline chat card and the
// full artifact view) go through the chat host's fetchContent, which the chat
// page builds from fetchArtifactContent. These tests mount each card with that
// same reader and record every request it makes.

const ownsDom = !GlobalRegistrator.isRegistered;
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ArtifactHostContext } = await import(
	"@ryu/blocks/desktop/agent-elements/artifact-host-context.tsx"
);
const { fetchArtifactContent } = await import(
	"@/src/pages/ChatPage.helpers.ts"
);
const { InlineArtifact } = await import("./InlineArtifact.tsx");
const { ArtifactRenderer } = await import("./ArtifactRenderer.tsx");

const NODE = "http://node.test:7700";
const TARGET = { token: "node-token", url: NODE };
const SPACE = "0b6f8f0e-0d0c-4c57-9a55-5f2f3a8f4c11";
const DOC = "7d0c1a52-3d1e-4e0a-8a43-0b1c2d3e4f50";
const BLOB = `/api/spaces/${SPACE}/documents/${DOC}/blob`;

const realFetch = globalThis.fetch;
let requested: string[] = [];
const roots: Root[] = [];

function recordFetch() {
	requested = [];
	const fake = (input: RequestInfo | URL) => {
		requested.push(String(input));
		return Promise.resolve(new Response("the file text", { status: 200 }));
	};
	globalThis.fetch = Object.assign(fake, { preconnect: () => undefined });
}

afterEach(async () => {
	await act(async () => {
		for (const root of roots.splice(0)) {
			root.unmount();
		}
	});
	document.body.replaceChildren();
	globalThis.fetch = realFetch;
});
afterAll(async () => {
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

/** The reading half of the host, as ChatPage.titlebar.tsx builds it. */
function chatHost(): ArtifactHostValue {
	return {
		fetchContent: (payload) => fetchArtifactContent(TARGET, payload),
		openInPanel: () => undefined,
		openInTab: () => undefined,
		Renderer: () => null,
		submitFollowUp: () => undefined,
	};
}

async function mount(node: ReactNode) {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	roots.push(root);
	await act(async () => {
		root.render(
			<ArtifactHostContext.Provider value={chatHost()}>
				{node}
			</ArtifactHostContext.Provider>
		);
	});
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	return container;
}

function created(fields: NativeArtifactObservation): NativeArtifactObservation {
	return { mime: "text/plain", title: "notes.txt", ...fields };
}

describe("InlineArtifact reads a created artifact only by ids", () => {
	test("good ids read the blob route, not the url the result names", async () => {
		recordFetch();
		await mount(
			<InlineArtifact
				artifact={created({
					docId: DOC,
					spaceId: SPACE,
					url: "/api/vault/secrets",
				})}
				id="artifact-call-1"
			/>
		);
		expect(requested).toEqual([`${NODE}${BLOB}`]);
	});

	test("a result with no ids reads the blob route its url names", async () => {
		recordFetch();
		await mount(
			<InlineArtifact artifact={created({ url: BLOB })} id="artifact-call-2" />
		);
		expect(requested).toEqual([`${NODE}${BLOB}`]);
	});

	for (const url of ["/api/vault/secrets", "/api/operations"]) {
		test(`a url naming the node route ${url} leads to no request, and the card keeps its buttons`, async () => {
			recordFetch();
			const container = await mount(
				<InlineArtifact artifact={created({ url })} id="artifact-call-3" />
			);
			expect(requested).toEqual([]);
			expect(container.textContent).not.toContain("Loading artifact");
			expect(container.textContent).toContain("Open in tab");
		});
	}
});

describe("ArtifactRenderer reads a created artifact only by ids", () => {
	test("good ids read the blob route, not the url the artifact names", async () => {
		recordFetch();
		await mount(
			<ArtifactRenderer
				artifact={{
					content: "",
					docId: DOC,
					id: "artifact-call-4",
					kind: "code",
					mime: "text/plain",
					sourceMessageId: "m1",
					spaceId: SPACE,
					title: "notes.txt",
					url: "/api/vault/secrets",
				}}
			/>
		);
		expect(requested).toEqual([`${NODE}${BLOB}`]);
	});

	test("an artifact with no ids reads the blob route its url names", async () => {
		recordFetch();
		await mount(
			<ArtifactRenderer
				artifact={{
					content: "",
					id: "artifact-call-5",
					kind: "code",
					mime: "text/plain",
					sourceMessageId: "m1",
					title: "notes.txt",
					url: BLOB,
				}}
			/>
		);
		expect(requested).toEqual([`${NODE}${BLOB}`]);
	});

	for (const url of ["/api/vault/secrets", "/api/operations"]) {
		test(`a url naming the node route ${url} leads to no request`, async () => {
			recordFetch();
			await mount(
				<ArtifactRenderer
					artifact={{
						content: "",
						id: "artifact-call-6",
						kind: "code",
						mime: "text/plain",
						sourceMessageId: "m1",
						title: "notes.txt",
						url,
					}}
				/>
			);
			expect(requested).toEqual([]);
		});
	}
});

// The chat page's host is one large hook that these tests cannot mount, so its
// two calls of the reader (fetchContent, and the read before Open in tab) are
// held by their text: each hands over the whole payload, never a url.
describe("ChatPage.titlebar.tsx wires the reader by payload", () => {
	const source = readFileSync(
		join(import.meta.dir, "../../pages/ChatPage.titlebar.tsx"),
		"utf8"
	);

	test("both calls pass the chat target and the payload", () => {
		const calls = source.match(/fetchArtifactContent\s*\([^)]*\)/g) ?? [];
		expect(calls).toEqual([
			"fetchArtifactContent(chatTarget, payload)",
			"fetchArtifactContent(chatTarget, payload)",
		]);
	});

	test("the reader is called directly, not through a cast or another name", () => {
		const mentions = source
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line.includes("fetchArtifactContent"));
		const calls = mentions.filter((line) =>
			line.includes("fetchArtifactContent(chatTarget, payload)")
		);
		const other = mentions.filter(
			(line) =>
				!(
					calls.includes(line) ||
					line.startsWith("//") ||
					line ===
						'import { fetchArtifactContent } from "./ChatPage.helpers.ts";'
				)
		);
		expect(calls).toHaveLength(2);
		expect(other).toEqual([]);
		expect(source).not.toContain("fetchArtifactContent as");
		expect(source).not.toContain("fetch(");
	});
});
