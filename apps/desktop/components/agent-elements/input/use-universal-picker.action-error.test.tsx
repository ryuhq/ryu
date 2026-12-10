// A provider pick or an agent install that Core refuses says so in a toast,
// instead of leaving the picker unchanged with no reason given.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ReactElement } from "react";
import type { UniversalPickerData } from "@/components/agent-elements/input/universal-picker-body.tsx";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const node = {
	url: "https://picker-errors.fixture",
	token: "picker-token",
	userJwt: null,
};
interface Shown {
	description?: string;
	title: string;
}
const shown: Shown[] = [];
const record = (options: Shown) => {
	shown.push(options);
	return "toast";
};
const saveFailure = new Error("Core refused the provider");
const installFailure = new Error("Core refused the install");

mock.module("@ryu/ui/components/sileo.tsx", () => ({
	toast: { error: record },
}));
mock.module("sileo", () => ({
	Toaster: () => null,
	sileo: { error: record, info: record, success: record },
}));
mock.module("@/src/hooks/useActiveNode.ts", () => ({
	resolveScopedNode: () => node,
	useActiveNode: () => node,
	useActiveNodeGetter: () => () => node,
	useActiveTarget: () => node,
	useActiveTargetGetter: () => () => node,
}));
mock.module("@/src/hooks/usePiConfig.ts", () => ({
	usePiConfig: () => ({
		catalog: null,
		config: null,
		save: () => Promise.reject(saveFailure),
	}),
}));
mock.module("@/src/hooks/useAgentsCatalog.ts", () => ({
	useAgentsCatalog: () => ({
		agents: [],
		install: () => Promise.reject(installFailure),
		pendingId: null,
	}),
}));
mock.module("@/src/contexts/entitlement-context.tsx", () => ({
	useEntitlementContext: () => ({
		requestUpgrade: () => undefined,
		verdict: null,
	}),
}));
mock.module("@/src/hooks/useGatewayConfigurable.ts", () => ({
	useCanManagePermission: () => false,
	useGatewayConfigurable: () => false,
}));
mock.module("@/src/hooks/useCreditGrants.ts", () => ({
	useCreditGrants: () => ({ pools: [] }),
}));
mock.module(
	"@/components/agent-elements/input/universal-picker-body.tsx",
	() => ({ UniversalPickerBody: () => null })
);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import(
	"@tanstack/react-query"
);
const { useUniversalPicker } = await import("./use-universal-picker.ts");
const { useUniversalPickerState } = await import(
	"./use-universal-picker-state.ts"
);

const params = {
	activeExtraSections: [],
	activeModelSection: null,
	agentId: "ryu",
	agents: [],
	onSelectAgent: () => undefined,
};
const originalFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: InstanceType<typeof QueryClient>;
let pickerData: UniversalPickerData | null = null;
let stateSave:
	| ((providerId: string, model: string | null, level: string | null) => void)
	| null = null;

function PickerProbe() {
	const { renderBody } = useUniversalPicker(params);
	const body = renderBody(() => undefined) as ReactElement<{
		data: UniversalPickerData;
	}>;
	pickerData = body.props.data;
	return null;
}

function StateProbe() {
	stateSave = useUniversalPickerState({ params }).saveProvider;
	return null;
}

async function until(check: () => boolean): Promise<void> {
	const deadline = Date.now() + 3000;
	while (!check()) {
		if (Date.now() >= deadline) {
			throw new Error(`No toast appeared: ${JSON.stringify(shown)}`);
		}
		await act(async () => {
			await Bun.sleep(5);
		});
	}
}

async function mount(probe: () => null): Promise<void> {
	const Probe = probe;
	await act(async () =>
		root.render(
			<QueryClientProvider client={client}>
				<Probe />
			</QueryClientProvider>
		)
	);
}

beforeEach(() => {
	shown.length = 0;
	pickerData = null;
	stateSave = null;
	client = new QueryClient({
		defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
	});
	globalThis.fetch = Object.assign(
		() =>
			Promise.resolve(Response.json({ error: "offline" }, { status: 503 })),
		{ preconnect: originalFetch.preconnect }
	);
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	client.clear();
});

afterAll(() => {
	globalThis.fetch = originalFetch;
});

test("a provider pick that fails to save shows why", async () => {
	await mount(PickerProbe);
	await act(async () => pickerData?.onUseProvider("openai"));
	await until(() => shown.length > 0);
	expect(shown).toEqual([
		{ description: saveFailure.message, title: "Could not switch model" },
	]);
});

test("an agent install that fails shows why", async () => {
	await mount(PickerProbe);
	await act(async () => pickerData?.onInstallExternal("acp:kiro"));
	await until(() => shown.length > 0);
	expect(shown).toEqual([
		{
			description: installFailure.message,
			title: "Couldn't install this agent",
		},
	]);
});

test("the picker state's provider save shows why it failed", async () => {
	await mount(StateProbe);
	await act(async () => stateSave?.("openai", null, null));
	await until(() => shown.length > 0);
	expect(shown).toEqual([{ title: saveFailure.message }]);
});
