import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ApprovalHost } from "./approval-host-context.tsx";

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

const { ApprovalHostContext, useApprovalHost } = await import(
	"./approval-host-context.tsx"
);
const { pushApprovalRecordPart } = await import("./approval-record-part.tsx");

type PartContext = Parameters<typeof pushApprovalRecordPart>[0];

const OPTIONS = [
	{ kind: "allow_once", name: "Allow once", optionId: "once" },
	{ kind: "allow_always", name: "Always allow", optionId: "always" },
	{ kind: "reject_once", name: "Deny", optionId: "no" },
];
const TOOL_CALL = { kind: "execute", rawInput: { command: "ls" } };

function prompt(requestId: string) {
	return {
		data: { options: OPTIONS, requestId, toolCall: TOOL_CALL },
		type: "data-ryu-permission",
	};
}

function record(requestId: string, status: string, optionKind?: string) {
	return {
		data: {
			optionKind,
			options: OPTIONS,
			requestId,
			status,
			toolCall: TOOL_CALL,
		},
		type: "data-ryu-permission-result",
	};
}

/** Draw every part of one message the way `AssistantParts` does. */
function draw(parts: unknown[], streaming: boolean): React.ReactNode[] {
	const nodes: React.ReactNode[] = [];
	const context = {
		isLast: true,
		isStreaming: streaming,
		msg: { id: "m1" },
		parts,
		pushPart: (node: React.ReactNode) => nodes.push(node),
	} as unknown as PartContext;
	for (let index = 0; index < parts.length; index++) {
		pushApprovalRecordPart(context, index);
	}
	return nodes;
}

let root: Root | null = null;
let container: HTMLElement | null = null;

afterEach(() => {
	act(() => root?.unmount());
	container?.remove();
	root = null;
	container = null;
});

function render(node: React.ReactNode): HTMLElement {
	const element = document.createElement("div");
	document.body.append(element);
	container = element;
	root = createRoot(element);
	act(() => root?.render(node));
	return element;
}

function states(element: HTMLElement): string[] {
	return [
		...element.querySelectorAll<HTMLElement>(
			'[data-testid="approval-record-card"]'
		),
	].map((card) => `${card.dataset.approvalRequest}:${card.dataset.state}`);
}

function fakeHost(
	activeRequestId: string | null,
	answers: Record<string, string | null> = {}
) {
	const sent: [string, string | null][] = [];
	const value: ApprovalHost = {
		activeRequestId,
		answerFor: (requestId) =>
			requestId in answers ? answers[requestId] : undefined,
		renderCall: (request) => <span data-host-call={request.requestId} />,
		respond: (requestId, optionId) => sent.push([requestId, optionId]),
	};
	return { sent, value };
}

describe("the approval card in a message", () => {
	test("parts that are not approvals draw nothing", () => {
		expect(draw([{ text: "hello", type: "text" }, null, "x"], true)).toEqual(
			[]
		);
	});

	test("the open request has buttons and answers through the host", () => {
		const host = fakeHost("perm-1");
		const element = render(
			<ApprovalHostContext.Provider value={host.value}>
				{draw([prompt("perm-1")], true)}
			</ApprovalHostContext.Provider>
		);
		expect(states(element)).toEqual(["perm-1:pending"]);
		// The call is drawn by the host, not by the card's own short form.
		expect(element.querySelector('[data-host-call="perm-1"]')).not.toBeNull();
		expect(element.querySelector("pre")).toBeNull();
		const allow = [...element.querySelectorAll("button")].find(
			(button) => button.textContent?.trim() === "Always allow"
		);
		act(() => allow?.click());
		expect(host.sent).toEqual([["perm-1", "always"]]);
	});

	test("only the request the host names can be answered", () => {
		const host = fakeHost("perm-2");
		const element = render(
			<ApprovalHostContext.Provider value={host.value}>
				{draw([prompt("perm-1"), prompt("perm-2")], true)}
			</ApprovalHostContext.Provider>
		);
		expect(states(element)).toEqual(["perm-1:waiting", "perm-2:pending"]);
		expect(element.querySelectorAll("button")).toHaveLength(OPTIONS.length);
	});

	test("the window's own answer shows until Core's record replaces it", () => {
		const host = fakeHost(null, { "perm-1": "once" });
		const first = render(
			<ApprovalHostContext.Provider value={host.value}>
				{draw([prompt("perm-1")], true)}
			</ApprovalHostContext.Provider>
		);
		expect(states(first)).toEqual(["perm-1:allowed"]);
		act(() => root?.unmount());
		first.remove();

		const second = render(
			<ApprovalHostContext.Provider value={host.value}>
				{draw([prompt("perm-1"), record("perm-1", "expired")], true)}
			</ApprovalHostContext.Provider>
		);
		expect(states(second)).toEqual(["perm-1:expired"]);
		expect(second.querySelectorAll("button")).toHaveLength(0);
	});

	test("after a reload the stored records draw frozen cards", () => {
		const element = render(
			<ApprovalHostContext.Provider value={fakeHost(null).value}>
				{draw(
					[
						record("perm-1", "approved", "allow_once"),
						record("perm-2", "approved", "allow_always"),
						record("perm-3", "rejected", "reject_once"),
						record("perm-4", "expired"),
						record("perm-5", "pending"),
					],
					false
				)}
			</ApprovalHostContext.Provider>
		);
		expect(states(element)).toEqual([
			"perm-1:allowed",
			"perm-2:always_allowed",
			"perm-3:denied",
			"perm-4:expired",
			"perm-5:unanswered",
		]);
		expect(element.querySelectorAll("button")).toHaveLength(0);
	});

	test("without a host the card shows the request and offers no buttons", () => {
		const element = render(<div>{draw([prompt("perm-1")], true)}</div>);
		expect(states(element)).toEqual(["perm-1:waiting"]);
		expect(element.querySelectorAll("button")).toHaveLength(0);
		expect(element.querySelector("pre")?.textContent).toBe("ls");
	});

	test("the host hook reads the mounted host, or null", () => {
		let seen: ApprovalHost | null | undefined;
		function Probe() {
			seen = useApprovalHost();
			return null;
		}
		const host = fakeHost("perm-1");
		const element = render(
			<ApprovalHostContext.Provider value={host.value}>
				<Probe />
			</ApprovalHostContext.Provider>
		);
		expect(seen).toBe(host.value);
		act(() => root?.unmount());
		element.remove();
		render(<Probe />);
		expect(seen).toBeNull();
	});
});
