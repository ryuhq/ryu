// Editing a message, regenerating a reply and paging to another version stop
// without a word when Core refuses or cannot be reached (their caller only
// checks for null or false), so the actions themselves must show the failure.

import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Node } from "@/src/store/useNodeStore.ts";
import type { Conversation } from "@/types/chat.ts";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const toasts: string[] = [];
mock.module("sileo", () => ({
	Toaster: () => null,
	sileo: {
		error: ({ title, description }: { title: string; description?: string }) =>
			toasts.push(`error:${title}:${description ?? ""}`),
	},
}));

let reply: () => Promise<Response> = () =>
	Promise.reject(new Error("unused"));
mock.module("./core-conversation.ts", () => ({
	coreFetch: () => reply(),
	summaryToConversation: (summary: unknown) => summary,
}));

const { useConversationActions } = await import(
	"./use-conversation-actions.ts"
);

let actions: ReturnType<typeof useConversationActions> | null = null;
const conversationsRef = { current: [] as Conversation[] };

function Harness() {
	actions = useConversationActions({
		activeNode: { token: null, url: "http://core.test", userJwt: null } as Node,
		conversationsRef,
		ownsAuthority: () => true,
		setConversations: () => undefined,
	});
	return null;
}

const root = createRoot(document.createElement("div"));
act(() => root.render(<Harness />));

beforeEach(() => {
	toasts.length = 0;
});

afterAll(async () => {
	act(() => root.unmount());
	await GlobalRegistrator.unregister();
});

test("an edit Core cannot be reached for shows why", async () => {
	reply = () => Promise.reject(new Error("Core is offline"));
	const result = await actions?.editMessage("c1", "m1", "new text");
	expect(result).toBeNull();
	expect(toasts).toEqual(["error:Couldn't edit this message:Core is offline"]);
});

test("a regenerate Core refuses shows an error", async () => {
	reply = () => Promise.resolve(new Response("nope", { status: 500 }));
	const ok = await actions?.regenerateMessage("c1", "m2");
	expect(ok).toBe(false);
	expect(toasts).toEqual(["error:Couldn't regenerate this reply:"]);
});

test("a version switch that fails shows an error", async () => {
	reply = () => Promise.reject(new Error("socket closed"));
	const ok = await actions?.selectVersion("c1", "v2");
	expect(ok).toBe(false);
	expect(toasts).toEqual(["error:Couldn't switch to that version:socket closed"]);
});

test("a successful version switch shows nothing", async () => {
	reply = () => Promise.resolve(new Response("{}", { status: 200 }));
	const ok = await actions?.selectVersion("c1", "v2");
	expect(ok).toBe(true);
	expect(toasts).toEqual([]);
});
