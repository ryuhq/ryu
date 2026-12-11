import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentCatalogEntry } from "@/src/lib/api/agents.ts";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const agent = (
	id: string,
	name: string,
	flags: Partial<AgentCatalogEntry> = {}
): AgentCatalogEntry =>
	({
		added: false,
		available: true,
		detected: false,
		engine: null,
		id,
		name,
		registryId: null,
		...flags,
	}) as AgentCatalogEntry;

// The node, as the mocks below answer for it.
const node = {
	agents: [] as AgentCatalogEntry[],
	blocked: [] as string[],
	capabilities: (): Promise<unknown> =>
		Promise.resolve({ node: null, permissions: { "app.install": true } }),
	install: (_id: string): Promise<void> => Promise.resolve(),
	installs: [] as string[],
	loading: false,
	reloads: 0,
};

mock.module("@/src/hooks/useAgentsCatalog.ts", () => ({
	useAgentsCatalog: () => ({
		agents: node.agents,
		error: null,
		install: (id: string) => {
			node.installs.push(id);
			return node.install(id);
		},
		loading: node.loading,
		pendingId: null,
		reload: () => {
			node.reloads += 1;
			return Promise.resolve();
		},
		uninstall: () => Promise.resolve(),
	}),
}));
mock.module("@/src/lib/api/agent-catalog-policy.ts", () => ({
	fetchPolicyBlockedAgentIds: () => Promise.resolve(new Set(node.blocked)),
}));
mock.module("@/src/lib/api/plugins-app-queries.ts", () => ({
	fetchAppLifecycleCapabilities: () => node.capabilities(),
}));
mock.module("@/src/lib/agent-catalog-logo.tsx", () => ({
	AgentCatalogLogo: () => null,
}));
mock.module("@/src/lib/agent-logos.tsx", () => ({ AgentLogo: () => null }));

const { act, StrictMode, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ApiError } = await import("@/src/lib/api/client.ts");
const { resetProviderSetupSession, useAgentProviderSetup } = await import(
	"./useAgentProviderSetup.tsx"
);

type Setup = ReturnType<typeof useAgentProviderSetup>;
const TARGET = { token: "node-token", url: "http://node.test", userJwt: null };
const RYU = { id: "acp:pi", label: "Ryu" };
const GOOSE = { id: "acp:goose", label: "Goose" };

const editor = {
	chooses: [] as string[],
	locked: false,
	roster: [RYU],
	setup: null as Setup | null,
};

function Editor({ opensOn }: { opensOn: string }) {
	const [chosenId, setChosenId] = useState(opensOn);
	editor.setup = useAgentProviderSetup({
		chosenId,
		disabled: editor.locked,
		onChoose: (id) => {
			editor.chooses.push(id);
			setChosenId(id);
		},
		roster: editor.roster,
		target: TARGET,
	});
	return null;
}

let unmount: (() => Promise<void>) | undefined;
const settle = () =>
	act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 20));
	});

async function open(opensOn: string, strict = true) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const container = document.createElement("div");
	const root = createRoot(container);
	// A new element each time, so a render with new node data is not skipped.
	const tree = () => (
		<QueryClientProvider client={client}>
			<Editor opensOn={opensOn} />
		</QueryClientProvider>
	);
	const render = () =>
		act(async () => {
			root.render(strict ? <StrictMode>{tree()}</StrictMode> : tree());
		});
	await render();
	await settle();
	unmount = async () => {
		await act(async () => root.unmount());
		client.clear();
	};
	return { render };
}

const setup = (): Setup => {
	if (!editor.setup) {
		throw new Error("the editor is not open");
	}
	return editor.setup;
};
const row = (id: string) => setup().providerRows.find((item) => item.id === id);
const pick = (id: string, times = 1) =>
	act(async () => {
		for (let count = 0; count < times; count += 1) {
			setup().pickProvider(id);
		}
	});
const pressSetUp = (times = 1) =>
	act(async () => {
		for (let count = 0; count < times; count += 1) {
			setup().setUpProvider();
		}
	});

/** An install the test finishes by hand. */
function heldInstall() {
	let finish: () => void = () => undefined;
	let fail: (error: unknown) => void = () => undefined;
	node.install = () =>
		new Promise<void>((resolve, reject) => {
			finish = resolve;
			fail = reject;
		});
	return {
		fail: (error: unknown) => act(async () => fail(error)),
		finish: () => act(async () => finish()),
	};
}

beforeEach(() => {
	resetProviderSetupSession();
	node.agents = [
		agent("ryu", "Ryu", { added: true, detected: null }),
		agent("acp:codex", "Codex", { detected: true }),
		agent("acp:goose", "Goose"),
		agent("acp:cursor", "Cursor", { available: false }),
		agent("acp:devin", "Devin", { available: false }),
	];
	node.blocked = ["acp:cursor"];
	node.capabilities = () =>
		Promise.resolve({ node: null, permissions: { "app.install": true } });
	node.install = () => Promise.resolve();
	node.installs = [];
	node.loading = false;
	node.reloads = 0;
	editor.chooses = [];
	editor.locked = false;
	editor.roster = [RYU];
	editor.setup = null;
});

afterEach(async () => {
	await unmount?.();
	unmount = undefined;
});

test("opening the editor on a provider that is not added starts no install", async () => {
	const { render } = await open("acp:goose");
	await render();
	await render();
	// Focus comes back to the window: the list refreshes, nothing is set up.
	await act(async () => {
		window.dispatchEvent(new Event("blur"));
		window.dispatchEvent(new Event("focus"));
	});
	await settle();
	expect(node.installs).toEqual([]);
	expect(editor.chooses).toEqual([]);
	expect(setup().providerStatus).toMatchObject({
		canSetUp: true,
		kind: "not-installed",
		name: "Goose",
	});
	expect(setup().providerSaveBlock).toBe("Set up Goose first.");
	expect(node.reloads).toBeGreaterThanOrEqual(2);
});

test("a pick starts exactly one install, through a double click, re-renders and strict mode", async () => {
	const held = heldInstall();
	const { render } = await open("acp:pi");
	await pick("acp:goose", 2);
	await render();
	await pick("acp:goose");
	await pressSetUp(2);
	expect(node.installs).toEqual(["acp:goose"]);
	expect(row("acp:goose")?.state).toBe("setting-up");
	expect(setup().providerStatus).toMatchObject({
		explain: true,
		kind: "setting-up",
		name: "Goose",
	});
	// Saving waits: the message names the state.
	expect(setup().providerSaveBlock).toBe("Goose is still being set up.");
	await held.finish();
});

test("saving waits for Ready: the block lifts when the roster lists the provider", async () => {
	const held = heldInstall();
	const { render } = await open("acp:pi");
	await pick("acp:goose");
	// The node answered, and its catalog marks the agent added.
	node.agents = node.agents.map((item) =>
		item.id === "acp:goose" ? { ...item, added: true } : item
	);
	await held.finish();
	await render();
	expect(setup().providerSaveBlock).toBe("Goose is still being set up.");
	editor.roster = [RYU, GOOSE];
	await render();
	expect(setup().providerSaveBlock).toBeNull();
	// The sentence about the download is still there to be read.
	expect(setup().providerStatus).toMatchObject({
		explain: true,
		kind: "ready",
		name: "Goose",
	});
	expect(row("acp:goose")).toMatchObject({ state: "ready", upFront: true });
	expect(node.installs).toEqual(["acp:goose"]);
});

test("a failure shows the node's reason, and Retry starts exactly one more install", async () => {
	const held = heldInstall();
	await open("acp:pi");
	await pick("acp:goose");
	await held.fail(
		new ApiError("/api/agents/catalog/install", 500, "disk is full")
	);
	expect(setup().providerStatus).toMatchObject({
		canSetUp: true,
		kind: "failed",
		name: "Goose",
		reason: "disk is full",
	});
	expect(row("acp:goose")?.state).toBe("failed");
	expect(setup().providerSaveBlock).toBe("Set up Goose first.");
	const retry = heldInstall();
	await pressSetUp(3);
	expect(node.installs).toEqual(["acp:goose", "acp:goose"]);
	expect(setup().providerStatus?.kind).toBe("setting-up");
	await retry.finish();
});

test("a blocked or unavailable row is not chosen and starts nothing", async () => {
	await open("acp:pi");
	await pick("acp:cursor", 2);
	await pick("acp:devin");
	expect(row("acp:cursor")?.state).toBe("blocked");
	expect(row("acp:devin")?.state).toBe("unavailable");
	expect(editor.chooses).toEqual([]);
	expect(node.installs).toEqual([]);
});

test("a bot that already points at a blocked provider cannot set it up", async () => {
	await open("acp:cursor");
	await pressSetUp(2);
	expect(node.installs).toEqual([]);
	expect(setup().providerStatus?.kind).toBe("blocked");
});

test("without the install permission a pick chooses, asks for an admin and starts nothing", async () => {
	node.capabilities = () =>
		Promise.resolve({ node: null, permissions: { "app.install": false } });
	await open("acp:pi");
	await pick("acp:goose", 2);
	await pressSetUp();
	expect(editor.chooses).toEqual(["acp:goose", "acp:goose"]);
	expect(node.installs).toEqual([]);
	expect(setup().providerStatus).toMatchObject({
		canSetUp: false,
		kind: "ask-admin",
		name: "Goose",
	});
	expect(setup().providerSaveBlock).toBe("Ask an admin to add Goose.");
});

test("while the permission is not known yet nothing starts; the button works once it is", async () => {
	let answer: (value: unknown) => void = () => undefined;
	node.capabilities = () =>
		new Promise((resolve) => {
			answer = resolve;
		});
	await open("acp:pi", false);
	await pick("acp:goose");
	expect(node.installs).toEqual([]);
	expect(setup().providerStatus).toMatchObject({
		canSetUp: false,
		kind: "not-installed",
	});
	await act(async () =>
		answer({ node: null, permissions: { "app.install": true } })
	);
	await settle();
	await pressSetUp();
	expect(node.installs).toEqual(["acp:goose"]);
});

test("when the permission read fails the editor does not guess: Core decides on the call", async () => {
	node.capabilities = () => Promise.reject(new Error("offline"));
	node.install = () =>
		Promise.reject(
			new ApiError("/api/agents/catalog/install", 403, "node ACL denied")
		);
	await open("acp:pi");
	await pick("acp:goose");
	await settle();
	expect(node.installs).toEqual(["acp:goose"]);
	expect(setup().providerStatus).toMatchObject({
		kind: "failed",
		reason: "node ACL denied",
	});
});

test("a locked bot chooses nothing and sets up nothing", async () => {
	editor.locked = true;
	await open("acp:goose");
	await pick("acp:codex");
	await pressSetUp();
	expect(editor.chooses).toEqual([]);
	expect(node.installs).toEqual([]);
	expect(setup().providerStatus?.canSetUp).toBe(false);
});

test("picking a ready provider only chooses it", async () => {
	editor.roster = [RYU, GOOSE];
	await open("acp:goose");
	await pick("acp:pi");
	expect(editor.chooses).toEqual(["acp:pi"]);
	expect(node.installs).toEqual([]);
	expect(setup().providerStatus).toBeNull();
	expect(setup().providerSaveBlock).toBeNull();
});

test("the download is explained for the first setup of a session only", async () => {
	await open("acp:pi");
	const first = heldInstall();
	await pick("acp:goose");
	expect(setup().providerStatus?.explain).toBe(true);
	await first.finish();
	const second = heldInstall();
	await pick("acp:codex");
	expect(node.installs).toEqual(["acp:goose", "acp:codex"]);
	expect(setup().providerStatus).toMatchObject({
		explain: false,
		kind: "setting-up",
		name: "Codex",
	});
	await second.finish();
});

test("the catalog is read again when the editor opens and when the window regains focus", async () => {
	await open("acp:pi", false);
	expect(node.reloads).toBe(1);
	await act(async () => {
		window.dispatchEvent(new Event("blur"));
		window.dispatchEvent(new Event("focus"));
	});
	expect(node.reloads).toBe(2);
	// Focus that never left reads nothing more.
	await act(async () => {
		window.dispatchEvent(new Event("focus"));
	});
	expect(node.reloads).toBe(2);
	expect(node.installs).toEqual([]);
});

test("rows keep the order ready, found, then the rest, with the found ones up front", async () => {
	await open("acp:pi");
	expect(
		setup().providerRows.map((item) => [item.id, item.state, item.upFront])
	).toEqual([
		["acp:pi", "ready", true],
		["acp:codex", "found", true],
		["acp:goose", "not-installed", false],
		["acp:cursor", "blocked", false],
		["acp:devin", "unavailable", false],
	]);
});
