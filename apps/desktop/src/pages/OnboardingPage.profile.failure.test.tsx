import { afterEach, beforeEach, expect, test } from "bun:test";
import {
	registerDomWithNativeNetworking,
	text,
	until,
} from "../components/settings/unswept-b.test-support.ts";

// Onboarding's import and profile steps: a thread that fails to import, a
// profile build that cannot start, and a cloud default that cannot be cleared
// must each show an error toast. Onboarding still moves on in every case.
registerDomWithNativeNetworking();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { useOnboardingProfileFlow } = await import(
	"./OnboardingPage.profile.ts"
);

type FlowInput = Parameters<typeof useOnboardingProfileFlow>[0];
type Flow = ReturnType<typeof useOnboardingProfileFlow>;

const NODE = { name: "local", token: "node-token", url: "http://127.0.0.1:7980" };
const realFetch = globalThis.fetch;
let root: ReturnType<typeof createRoot> | null = null;
let flow: Flow | null = null;
const importedIds: string[][] = [];
let finished = 0;
let scanned = 0;

function stubCore(): void {
	globalThis.fetch = (async (
		input: Parameters<typeof fetch>[0],
		init?: RequestInit
	) => {
		const request = input instanceof Request ? input : null;
		const url = new URL(request ? request.url : String(input));
		if (url.pathname === "/api/agents/codex/threads/import") {
			const raw = request ? await request.clone().text() : String(init?.body);
			const body = JSON.parse(raw) as { thread_id?: string };
			if (body.thread_id === "thread-ok") {
				return Response.json({ conversation_id: "conversation-1" });
			}
			return Response.json({ error: "Transcript unreadable" }, { status: 500 });
		}
		return Response.json({ error: "Core is unavailable" }, { status: 500 });
	}) as typeof fetch;
	window.fetch = globalThis.fetch;
}

function input(): FlowInput {
	const noop = () => undefined;
	const base = {
		agentSuggestionIdentityModes: new Map(),
		agentSuggestions: [],
		agentSuggestionsSubmitting: false,
		cloudSelection: { agent_id: null, model: null },
		companyKnowledgeEnabled: false,
		connections: [],
		desktopOnboardingPending: false,
		entitlementStateRef: { current: { paid: false } },
		finishNodeOnly: () => {
			finished += 1;
		},
		gatewaySetupAllowed: false,
		getActiveNode: () => NODE,
		guardAgentCreation: () => true,
		importedConversationIds: [],
		importing: false,
		nodeOnboardingPending: false,
		nodeSetupKind: "personal",
		organizations: [],
		phase: "imports",
		profileJob: null,
		reviewedAgentSuggestions: new Set(),
		scanOnboardingThreads: async () => {
			scanned += 1;
		},
		selectedAgentSuggestions: new Set(),
		selectedOrganizationId: null,
		setAgentSuggestionIdentityModes: noop,
		setAgentSuggestions: noop,
		setAgentSuggestionsError: noop,
		setAgentSuggestionsSubmitting: noop,
		setCloudSelection: noop,
		setImportedConversationIds: (ids: string[]) => {
			importedIds.push(ids);
		},
		setImporting: noop,
		setPhase: noop,
		setProfileJob: noop,
		setProfileStartedAt: noop,
		setReviewedAgentSuggestions: noop,
		setSelectedAgentSuggestions: noop,
		setSubmitting: noop,
		submitting: false,
		threadGroups: [
			{
				agentId: "codex",
				agentName: "Codex",
				threads: [{ id: "thread-ok" }, { id: "thread-broken" }],
			},
		],
	};
	return base as unknown as FlowInput;
}

beforeEach(async () => {
	stubCore();
	const props = input();
	function Harness() {
		flow = useOnboardingProfileFlow(props);
		return null;
	}
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				<Toaster />
				<Harness />
			</>
		)
	);
});

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	globalThis.fetch = realFetch;
	window.fetch = realFetch;
	flow = null;
	importedIds.length = 0;
	finished = 0;
	scanned = 0;
	sileo.clear();
	document.body.replaceChildren();
});

test("a thread that fails to import is named in an error toast, the rest still import", async () => {
	await act(async () => {
		await flow?.importOnboardingThreads();
	});
	await until(
		() => text().includes("1 conversation couldn't be imported"),
		"import failure toast"
	);
	expect(importedIds).toEqual([["conversation-1"]]);
	expect(finished).toBe(1);
});

test("a profile build that cannot start shows an error toast and onboarding moves on", async () => {
	await act(async () => {
		flow?.startOnboardingProfile();
	});
	await until(
		() => text().includes("Couldn't start building your profile"),
		"profile start failure toast"
	);
	expect(finished).toBe(1);
});

test("a cloud default that cannot be cleared on skip shows an error toast", async () => {
	await act(async () => {
		await flow?.skipCloudDefault();
	});
	await until(
		() => text().includes("Could not save your cloud default. Try again."),
		"cloud default failure toast"
	);
	expect(scanned).toBe(1);
});
