import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
	registerDomWithNativeNetworking,
	text,
	until,
} from "../components/settings/unswept-b.test-support.ts";

// Onboarding's workspace steps: failed reads must not pass for "nothing
// there", and a provider key or organization pick that fails must show an
// error toast instead of moving on as if it had worked.
registerDomWithNativeNetworking();

const reported: { area?: string; error: unknown }[] = [];
mock.module("@/src/lib/crash.ts", () => ({
	reportError: (error: unknown, context?: { tags?: { area?: string } }) => {
		reported.push({ area: context?.tags?.area, error });
		return null;
	},
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { useOnboardingWorkspace } = await import(
	"./OnboardingPage.workspace.ts"
);

type WorkspaceInput = Parameters<typeof useOnboardingWorkspace>[0];
type Workspace = ReturnType<typeof useOnboardingWorkspace>;

const NODE = {
	name: "local",
	token: "node-token",
	url: "http://127.0.0.1:7980",
};
const TARGET = { token: "node-token", url: "http://127.0.0.1:7980" };
const realFetch = globalThis.fetch;
let root: ReturnType<typeof createRoot> | null = null;
let workspace: Workspace | null = null;
let composioConfigured = false;
let orgSwitchOk = false;
const phases: string[] = [];
const checkFailed: boolean[] = [];
const toolkits: unknown[][] = [];

function stubCore(): void {
	globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
		const url = new URL(
			input instanceof Request ? input.url : String(input),
			"http://127.0.0.1:7980"
		);
		if (url.pathname === "/api/auth/organization/set-active" && orgSwitchOk) {
			return Response.json({});
		}
		if (url.pathname === "/api/composio/status" && composioConfigured) {
			return Response.json({ base_url: "", configured: true });
		}
		return Response.json({ error: "Service unavailable" }, { status: 500 });
	}) as typeof fetch;
	window.fetch = globalThis.fetch;
}

function input(): WorkspaceInput {
	const noop = () => undefined;
	const base = {
		allowedAgentIds: [],
		cloudSelection: { agent_id: null, model: null },
		connectingToolkit: null,
		entitlementStateRef: { current: { paid: false } },
		foundAgents: [],
		getActiveNode: () => NODE,
		localSelection: { agent_id: null, model: null },
		nodeOnboardingPending: false,
		paidPlan: false,
		phaseRef: { current: "cloud-default" },
		providerBusyId: null,
		selectedOrganizationId: "org-2",
		setChannelConfigs: noop,
		setCloudSelection: noop,
		setConfiguredProviderIds: noop,
		setConnectingToolkit: noop,
		setConnections: noop,
		setConnectionsCheckFailed: (next: boolean) => {
			checkFailed.push(next);
		},
		setGatewayAccess: noop,
		setGatewaySetupAllowed: noop,
		setLaneSaveError: noop,
		setOrganizations: noop,
		setPhase: (next: string) => {
			phases.push(next);
		},
		setPiProviders: noop,
		setProfileAlreadyBuilt: noop,
		setProviderBusyId: noop,
		setSelectedOrganizationId: noop,
		setSubmitting: noop,
		setThreadGroups: noop,
		setToolkits: (next: unknown[]) => {
			toolkits.push(next);
		},
		submitting: false,
		suggestedAgents: [],
		waitForPaidPlan: async () => false,
	};
	return base as unknown as WorkspaceInput;
}

beforeEach(async () => {
	stubCore();
	const props = input();
	function Harness() {
		workspace = useOnboardingWorkspace(props);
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
	workspace = null;
	composioConfigured = false;
	orgSwitchOk = false;
	reported.length = 0;
	phases.length = 0;
	checkFailed.length = 0;
	toolkits.length = 0;
	sileo.clear();
	document.body.replaceChildren();
});

test("a failed provider catalog read is reported, not only shown as no providers", async () => {
	await act(async () => {
		await workspace?.loadProviderCatalog(TARGET);
	});
	expect(reported.map((entry) => entry.area)).toEqual(["onboarding-providers"]);
});

// The connections read is internal; continuing past the organization step
// runs it after a successful switch.
test("an unreadable connections status shows the could-not-verify state", async () => {
	orgSwitchOk = true;
	await act(async () => {
		await workspace?.continueOrganization();
	});
	expect(checkFailed.at(-1)).toBe(true);
	expect(phases.at(-1)).toBe("guidance");
});

test("a failed app list read is reported, not only shown as nothing to connect", async () => {
	orgSwitchOk = true;
	composioConfigured = true;
	await act(async () => {
		await workspace?.continueOrganization();
	});
	expect(toolkits.at(-1)).toEqual([]);
	expect(reported.map((entry) => entry.area)).toContain("onboarding-toolkits");
});

test("a refused provider key shows an error toast", async () => {
	await act(async () => {
		workspace?.configureOnboardingProvider("openai", "sk-test");
	});
	await until(
		() => text().includes("Could not connect this provider."),
		"provider failure toast"
	);
});

test("a failed organization switch shows an error toast and does not move on", async () => {
	await act(async () => {
		await workspace?.continueOrganization();
	});
	await until(
		() => text().includes("Could not switch to that organization."),
		"organization switch failure toast"
	);
	expect(phases).toEqual([]);
});
