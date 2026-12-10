import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type {
	AgentThreadLoader,
	AgentThreadSnapshot,
} from "./agent-message-thread.ts";

// The "Messaged N agents" line, mounted, with a host that can read the stored
// pair history: what a reader sees once the reply is in storage.
const registeredDom = globalThis.document === undefined;
if (registeredDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
Reflect.set(Element.prototype, "getAnimations", () => []);
afterAll(async () => {
	if (registeredDom) {
		await GlobalRegistrator.unregister();
	}
});

const { AgentMessagesMarker } = await import("./agent-messages-marker.tsx");
const { isWithinPollWindow } = await import("./agent-message-run.ts");

const identities = {
	current: { id: "builder", name: "Build Agent" },
	resolve: (id: string) =>
		({
			marketing: { id: "marketing", name: "Launch Agent" },
			reviewer: { id: "reviewer", name: "Review Agent" },
		})[id],
};

function sent(to: string, text: string, id: string) {
	return {
		input: { text, to },
		output: { from: "builder", id, ok: true, to },
		state: "output-available",
		toolCallId: `call-${id}`,
		type: "tool-mcp-agent-comms.agents.send",
	};
}

const request = {
	from: "builder",
	seq: 4,
	text: "Can you review the retry patch?",
	to: "reviewer",
};
const answer = {
	from: "reviewer",
	seq: 6,
	text: "Reviewed. One nit on the retry count.",
	to: "builder",
};

const roots: Root[] = [];
afterEach(async () => {
	for (const root of roots.splice(0)) {
		await act(async () => root.unmount());
	}
	document.body.replaceChildren();
});

/** Lets the loader's promise settle and React draw the result. */
async function settle(): Promise<void> {
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 5));
	});
}

async function render(node: ReactNode): Promise<HTMLElement> {
	const mount = document.createElement("div");
	document.body.append(mount);
	const root = createRoot(mount);
	roots.push(root);
	await act(async () => {
		root.render(node);
	});
	await settle();
	return mount;
}

function states(mount: HTMLElement): string[] {
	return [
		...mount.querySelectorAll<HTMLElement>('[data-testid="agent-message-row"]'),
	].map((row) => row.dataset.state ?? "");
}

function button(mount: HTMLElement, testId: string): HTMLElement {
	const found = mount.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
	if (!found) {
		throw new Error(`${testId} did not render`);
	}
	return found;
}

describe("a run of agent messages with stored history", () => {
	test("a lone message shows its row at once, with the stored reply", async () => {
		const calls: string[] = [];
		const loadThread: AgentThreadLoader = async (self, peer) => {
			calls.push(`${self}>${peer}`);
			return { messages: [request, answer], queued: [] };
		};
		const mount = await render(
			<AgentMessagesMarker
				chatStatus="ready"
				context={{ ...identities, loadThread }}
				parts={[sent("reviewer", request.text, "m4")]}
			/>
		);
		expect(calls).toEqual(["builder>reviewer"]);
		expect(states(mount)).toEqual(["replied"]);
		expect(mount.textContent).toContain("Review Agent replied");
		expect(mount.textContent).toContain(answer.text);
		// Nothing can still change, so there is nothing to check for.
		expect(
			mount.querySelector('[data-testid="agent-messages-refresh"]')
		).toBeNull();
	});

	test("without a host reader the row stays on 'Delivered'", async () => {
		const mount = await render(
			<AgentMessagesMarker
				chatStatus="ready"
				context={identities}
				parts={[sent("reviewer", request.text, "m4")]}
			/>
		);
		expect(states(mount)).toEqual(["delivered"]);
	});

	test("a failed read is shown as 'Delivered', not as an error", async () => {
		const loadThread: AgentThreadLoader = () =>
			Promise.reject(new Error("offline"));
		const mount = await render(
			<AgentMessagesMarker
				chatStatus="ready"
				context={{ ...identities, loadThread }}
				parts={[sent("reviewer", request.text, "m4")]}
			/>
		);
		expect(states(mount)).toEqual(["delivered"]);
	});

	test("several messages fold, count the replies, and open in place", async () => {
		const loadThread: AgentThreadLoader = async (_self, peer) =>
			peer === "reviewer"
				? { messages: [request, answer], queued: [] }
				: {
						messages: [
							{ from: "builder", seq: 5, text: "Draft", to: "marketing" },
						],
						queued: ["m5"],
					};
		const mount = await render(
			<AgentMessagesMarker
				chatStatus="ready"
				context={{ ...identities, loadThread }}
				parts={[
					sent("reviewer", request.text, "m4"),
					sent("marketing", "Draft the launch post", "m5"),
				]}
			/>
		);
		expect(states(mount)).toEqual([]);
		expect(mount.textContent).not.toContain(request.text);
		expect(button(mount, "agent-messages-replied").textContent?.trim()).toBe(
			"· 1 of 2 replied"
		);
		const toggle = button(mount, "agent-messages-toggle");
		expect(toggle.getAttribute("aria-expanded")).toBe("false");

		await act(async () => toggle.click());
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		expect(states(mount)).toEqual(["replied", "queued"]);
		expect(mount.textContent).toContain(request.text);
		expect(mount.textContent).toContain(
			"Launch Agent reads it at the start of its next turn."
		);

		await act(async () => toggle.click());
		expect(states(mount)).toEqual([]);
	});

	test("'Check for replies' reads the history again and shows the new reply", async () => {
		let stored: AgentThreadSnapshot = { messages: [request], queued: [] };
		let reads = 0;
		const loadThread: AgentThreadLoader = async () => {
			reads += 1;
			return stored;
		};
		const mount = await render(
			<AgentMessagesMarker
				chatStatus="ready"
				context={{ ...identities, loadThread }}
				parts={[sent("reviewer", request.text, "m4")]}
			/>
		);
		expect(states(mount)).toEqual(["no-reply"]);
		expect(reads).toBe(1);

		stored = { messages: [request, answer], queued: [] };
		await act(async () => button(mount, "agent-messages-refresh").click());
		await settle();
		expect(reads).toBe(2);
		expect(states(mount)).toEqual(["replied"]);
		expect(mount.textContent).toContain(answer.text);
	});

	test("a call still in flight is not looked up", async () => {
		let reads = 0;
		const loadThread: AgentThreadLoader = async () => {
			reads += 1;
			return null;
		};
		const mount = await render(
			<AgentMessagesMarker
				chatStatus="streaming"
				context={{ ...identities, loadThread }}
				parts={[
					{
						input: { text: request.text, to: "reviewer" },
						state: "input-available",
						toolCallId: "call-1",
						type: "tool-mcp-agent-comms.agents.send",
					},
				]}
			/>
		);
		expect(reads).toBe(0);
		expect(states(mount)).toEqual(["sending"]);
	});
});

describe("the reply timer window", () => {
	const now = Date.parse("2026-11-19T12:00:00Z");

	test("covers a run sent in the last half hour", () => {
		expect(isWithinPollWindow(new Date(now - 60_000), now)).toBe(true);
		expect(isWithinPollWindow(new Date(now - 29 * 60_000), now)).toBe(true);
	});

	test("leaves out old runs and runs without a time", () => {
		expect(isWithinPollWindow(new Date(now - 31 * 60_000), now)).toBe(false);
		expect(isWithinPollWindow(undefined, now)).toBe(false);
		expect(isWithinPollWindow(new Date(Number.NaN), now)).toBe(false);
	});
});
