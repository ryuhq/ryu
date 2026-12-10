import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import type { SharedFile } from "@/src/lib/shared-files.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const opened: { path: string; opts?: Record<string, unknown> }[] = [];
const scrolls: string[] = [];
const stored: string[] = [];
const saved: string[] = [];
let route = "createCurrent";

mock.module("@/src/contexts/TabsContext.tsx", () => ({
	useTabSelector: (
		select: (state: {
			openTab: (path: string, opts?: Record<string, unknown>) => string;
			requestScrollToMessage: (id: string, messageId: string) => void;
		}) => unknown
	) =>
		select({
			openTab: (path, opts) => {
				opened.push({ opts, path });
				return "tab";
			},
			requestScrollToMessage: (id, messageId) =>
				scrolls.push(`${id}/${messageId}`),
		}),
}));
mock.module("@/src/lib/api/spaces.ts", () => ({
	fetchSpaceFileBlob: (_target: ApiTarget, spaceId: string, docId: string) => {
		stored.push(`${spaceId}/${docId}`);
		return Promise.resolve(new Blob(["x"]));
	},
}));
mock.module("@/src/lib/window-routing.ts", () => ({
	conversationEntityKey: (id: string) => `conversation:${id}`,
	routeEntityOpen: () => Promise.resolve(route),
}));
mock.module("@ryu/blocks/desktop/agent-elements/file-card-download.ts", () => ({
	blobFromFileUrl: (url: string) =>
		Promise.resolve(url.startsWith("data:") ? new Blob(["d"]) : null),
	saveBlobAs: (_blob: Blob, name: string) => {
		saved.push(name);
		return name;
	},
}));

const { useSharedFileHandlers } = await import("./useSharedFileHandlers.ts");
const { useArtifactStore } = await import("@/src/store/useArtifactStore.ts");

const target: ApiTarget = {
	url: "http://node.test",
	token: "t",
	userJwt: null,
};

function file(overrides: Partial<SharedFile> = {}): SharedFile {
	return {
		conversationId: "c1",
		conversationTitle: "Launch plan",
		id: "c1:m1:0",
		messageId: "m1",
		name: "brief.pdf",
		origin: "attachment",
		postedBy: { kind: "user" },
		...overrides,
	};
}

let root: Root | null = null;
let handlers: ReturnType<typeof useSharedFileHandlers> | null = null;

function Probe({ node }: { node: ApiTarget }) {
	handlers = useSharedFileHandlers(node);
	return null;
}

beforeEach(() => {
	opened.length = 0;
	scrolls.length = 0;
	stored.length = 0;
	saved.length = 0;
	route = "createCurrent";
	root = createRoot(document.createElement("div"));
	act(() => root?.render(<Probe node={target} />));
});

afterEach(() => {
	act(() => root?.unmount());
	root = null;
});

async function flush() {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
	});
}

describe("useSharedFileHandlers", () => {
	test("an artifact with its body opens in an artifact tab", () => {
		const artifact = {
			content: "<p>x</p>",
			id: "artifact-call1",
			kind: "html" as const,
			sourceMessageId: "m1",
			title: "Page",
		};
		handlers?.onOpen(file({ artifact, origin: "artifact" }));
		expect(opened[0]?.path).toBe("/artifact/artifact-call1");
		expect(
			useArtifactStore.getState().artifacts["artifact-call1"]
		).toBeDefined();
	});

	test("a stored file opens in the Space file tab", () => {
		handlers?.onOpen(file({ docId: "d1", spaceId: "s1" }));
		expect(opened).toEqual([
			{ opts: { title: "brief.pdf" }, path: "/spaces/s1/file/d1" },
		]);
	});

	test("an inline file downloads, a stored one through the node", async () => {
		handlers?.onOpen(file({ url: "data:application/pdf;base64,AA" }));
		handlers?.onDownload(file({ docId: "d1", spaceId: "s1" }));
		await flush();
		expect(stored).toEqual(["s1/d1"]);
		expect(saved).toEqual(["brief.pdf", "brief.pdf"]);
	});

	test("anything else jumps to its message", async () => {
		handlers?.onOpen(file({ url: "https://cdn.test/a.pdf" }));
		await flush();
		expect(opened).toEqual([
			{ opts: { conversationId: "c1", title: "Launch plan" }, path: "/chat" },
		]);
		expect(scrolls).toEqual(["c1/m1"]);
	});

	test("a chat another window shows is left to that window", async () => {
		route = "focused";
		handlers?.onShowInChat(file());
		await flush();
		expect(opened).toEqual([]);
	});
});
