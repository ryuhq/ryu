import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { Conversation } from "@/types/chat.ts";

// The closed panel: the Sessions button of the thread bar. What the open panel
// shows (the List and Graph views over a live nest) is driven in a real
// browser by apps/desktop/e2e/thread-graph-story.spec.ts, and its parts have
// their own tests: ThreadTreeList, ThreadTreeGraph, loadThreadTree and the
// layout.
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// A Core that counts what it is asked: a closed panel must ask for nothing.
const asked: string[] = [];
const server = Bun.serve({
	fetch(request) {
		asked.push(new URL(request.url).pathname);
		return Response.json({ nodes: [], truncated: false });
	},
	hostname: "127.0.0.1",
	port: 0,
});
const target = {
	token: "fixture-node",
	url: server.url.toString(),
	userJwt: "fixture-delegation",
};
afterAll(() => server.stop(true));

const { createRoot } = await import("react-dom/client");
const { ThreadSessionsPanel } = await import("./ThreadSessionsPanel.tsx");

const conversation: Conversation = {
	createdAt: 1,
	id: "main",
	messages: [],
	title: "Main thread",
	updatedAt: 7,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	asked.length = 0;
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

async function render(sessionCount: number) {
	await act(async () => {
		root.render(
			<ThreadSessionsPanel
				agentName={() => undefined}
				conversation={conversation}
				conversations={[conversation]}
				onOpenConversation={() => undefined}
				sessionCount={sessionCount}
				target={target}
			/>
		);
	});
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 20));
	});
}

const trigger = () =>
	container.querySelector<HTMLElement>('[data-testid="sessions-trigger"]');

test("the Sessions button says how many sessions the thread spawned", async () => {
	await render(3);
	expect(trigger()?.textContent).toBe("Sessions (3)");
});

test("a thread that spawned nothing gets the plain Sessions button", async () => {
	await render(0);
	expect(trigger()?.textContent).toBe("Sessions");
});

test("a closed panel draws no view and asks Core for nothing", async () => {
	await render(3);
	expect(document.querySelector('[data-testid="sessions-panel"]')).toBeNull();
	expect(document.querySelector('[data-testid="thread-graph"]')).toBeNull();
	expect(asked).toEqual([]);
});
