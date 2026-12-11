import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ApprovalHost } from "@ryu/blocks/desktop/agent-elements/approval-host-context.tsx";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { answeredPermissionKey } from "@/src/store/useInterfaceDetailStore.ts";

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

const {
	approvalAnswer,
	ChatApprovalHost,
	openApprovalRequestId,
	recordApprovalAnswer,
} = await import("./approval-card-host.tsx");
const { useApprovalHost } = await import(
	"@ryu/blocks/desktop/agent-elements/approval-host-context.tsx"
);

type Scope = Parameters<typeof ChatApprovalHost>[0]["scope"];

const NODE = "http://127.0.0.1:7980";

function scope(overrides: Partial<Scope> = {}): Scope {
	return {
		activePermission: { requestId: "perm-1" },
		chatTarget: { url: NODE },
		convId: "conv-a",
		draftConvId: { current: "conv-draft" },
		effectiveStatus: "streaming",
		respondToPermission: () => undefined,
		...overrides,
	};
}

function key(threadId: string, requestId: string) {
	return answeredPermissionKey({ nodeUrl: NODE, requestId, threadId });
}

let root: Root | null = null;
let container: HTMLElement | null = null;
let seen: ApprovalHost | null = null;
let renders = 0;

function Probe() {
	seen = useApprovalHost();
	renders += 1;
	return null;
}

function mount(value: Scope) {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	act(() =>
		root?.render(
			<ChatApprovalHost scope={value}>
				<Probe />
			</ChatApprovalHost>
		)
	);
}

afterEach(() => {
	act(() => root?.unmount());
	container?.remove();
	root = null;
	container = null;
	seen = null;
	renders = 0;
});

describe("the open request", () => {
	test("is the chat's open permission while the turn runs", () => {
		expect(openApprovalRequestId(scope())).toBe("perm-1");
		expect(openApprovalRequestId(scope({ effectiveStatus: "submitted" }))).toBe(
			"perm-1"
		);
	});

	test("is nothing once the turn ended, or when nothing is asked", () => {
		expect(
			openApprovalRequestId(scope({ effectiveStatus: "ready" }))
		).toBeNull();
		expect(
			openApprovalRequestId(scope({ effectiveStatus: "error" }))
		).toBeNull();
		expect(openApprovalRequestId(scope({ activePermission: null }))).toBeNull();
	});
});

describe("answers this window gave", () => {
	test("an answer is remembered by its key, a dismissal as null", () => {
		expect(approvalAnswer(key("conv-store", "perm-1"))).toBeUndefined();
		recordApprovalAnswer(key("conv-store", "perm-1"), "allow");
		recordApprovalAnswer(key("conv-store", "perm-2"), null);
		expect(approvalAnswer(key("conv-store", "perm-1"))).toBe("allow");
		expect(approvalAnswer(key("conv-store", "perm-2"))).toBeNull();
		expect(approvalAnswer(key("conv-other", "perm-1"))).toBeUndefined();
	});

	test("the newest answer for a request replaces the earlier one", () => {
		recordApprovalAnswer(key("conv-again", "perm-1"), "allow");
		recordApprovalAnswer(key("conv-again", "perm-1"), "deny");
		expect(approvalAnswer(key("conv-again", "perm-1"))).toBe("deny");
	});

	test("only the newest answers are kept", () => {
		recordApprovalAnswer(key("conv-old", "perm-1"), "allow");
		for (let index = 0; index < 200; index++) {
			recordApprovalAnswer(key("conv-fill", `perm-${index}`), "allow");
		}
		expect(approvalAnswer(key("conv-old", "perm-1"))).toBeUndefined();
		expect(approvalAnswer(key("conv-fill", "perm-199"))).toBe("allow");
	});
});

describe("ChatApprovalHost", () => {
	test("hands the card the open request and ChatPage's own answer path", () => {
		const sent: [string, string | null][] = [];
		mount(
			scope({
				respondToPermission: (requestId, optionId) =>
					sent.push([requestId, optionId]),
			})
		);
		expect(seen?.activeRequestId).toBe("perm-1");
		seen?.respond("perm-1", "allow");
		seen?.respond("perm-1", null);
		expect(sent).toEqual([
			["perm-1", "allow"],
			["perm-1", null],
		]);
	});

	test("draws the call with the composer prompt's rows, secrets masked", () => {
		mount(scope());
		const node = seen?.renderCall({
			options: [
				{ kind: "allow_once", name: "Allow once", optionId: "allow_once" },
				{
					kind: "allow_always",
					name: "Allow for this chat",
					optionId: "allow_session",
				},
			],
			requestId: "perm-1",
			toolCall: {
				i18n: {
					detail: "POST /api/mcp/servers",
					title: { args: {}, message: "Change a Ryu setting" },
				},
				rawInput: {
					body: {
						command: "npx",
						env: { API_KEY: "sk-live-1" },
						name: "files",
					},
				},
			},
		});
		const element = document.createElement("div");
		document.body.append(element);
		const callRoot = createRoot(element);
		act(() => callRoot.render(node));
		const text = element.textContent ?? "";
		expect(
			element.querySelector('[data-testid="permission-call-detail"]')
		).not.toBeNull();
		expect(text).toContain("POST /api/mcp/servers");
		expect(text).toContain("npx");
		expect(text).toContain("API_KEY");
		expect(text).not.toContain("sk-live-1");
		expect(text).toContain("also allows every later call to this endpoint");
		act(() => callRoot.unmount());
		element.remove();
	});

	test("offers no open request once the turn is over", () => {
		mount(scope({ effectiveStatus: "ready" }));
		expect(seen?.activeRequestId).toBeNull();
	});

	test("an answer reaches the cards of its own thread and node only", () => {
		mount(scope({ convId: "conv-host" }));
		expect(seen?.answerFor("perm-7")).toBeUndefined();
		const before = renders;
		act(() => recordApprovalAnswer(key("conv-host", "perm-7"), "always"));
		expect(renders).toBeGreaterThan(before);
		expect(seen?.answerFor("perm-7")).toBe("always");
		act(() => recordApprovalAnswer(key("conv-elsewhere", "perm-8"), "allow"));
		expect(seen?.answerFor("perm-8")).toBeUndefined();
	});

	test("a chat with no saved conversation yet uses its draft id", () => {
		mount(scope({ convId: null }));
		act(() => recordApprovalAnswer(key("conv-draft", "perm-9"), null));
		expect(seen?.answerFor("perm-9")).toBeNull();
	});
});
