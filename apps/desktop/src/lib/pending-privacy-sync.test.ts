import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

interface FakeNode {
	name: string;
	token: string | null;
	url: string;
	userJwt: string | null;
}
interface FakeState {
	activeNodeOnline: boolean | null;
	getActiveNode: () => FakeNode;
}

const localNode: FakeNode = {
	name: "local",
	url: "http://127.0.0.1:7980",
	token: "local-token",
	userJwt: null,
};
const cloudNode: FakeNode = {
	name: "cloud",
	url: "https://core.ryuhq.test",
	token: null,
	userJwt: null,
};

let active = localNode;
let state: FakeState = {
	activeNodeOnline: null,
	getActiveNode: () => active,
};
const listeners = new Set<(state: FakeState) => void>();
const fakeStore = {
	getState: () => state,
	subscribe: (listener: (state: FakeState) => void) => {
		listeners.add(listener);
		return () => listeners.delete(listener);
	},
};

function publish(next: Partial<FakeState>, node: FakeNode = active) {
	active = node;
	state = { ...state, ...next, getActiveNode: () => active };
	for (const listener of listeners) {
		listener(state);
	}
}

mock.module("@/src/store/useNodeStore.ts", () => ({ useNodeStore: fakeStore }));
mock.module("@/src/lib/api/preferences.ts", () => ({
	setProductAnalyticsEnabled: () => Promise.resolve(true),
	setCommunityStatsEnabled: () => Promise.resolve(true),
	setCrashReportsEnabled: () => Promise.resolve(true),
	setDiagnosticsExportEnabled: () => Promise.resolve(true),
}));

const { startPendingPrivacySync } = await import("./pending-privacy-sync.ts");
const { recordBrowserPrivacyChoice } = await import(
	"./browser-privacy-choices.ts"
);

type Sync = NonNullable<Parameters<typeof startPendingPrivacySync>[1]>;
const syncCalls: Array<{ token: string | null; url: string }> = [];
let syncResult: () => Promise<Record<string, boolean>> = () =>
	Promise.resolve({});
const sync = ((target: { token: string | null; url: string }) => {
	syncCalls.push({ url: target.url, token: target.token });
	return syncResult();
}) as unknown as Sync;
const store = fakeStore as unknown as NonNullable<
	Parameters<typeof startPendingPrivacySync>[0]
>;
const previousSurface = process.env.VITE_RYU_SURFACE;
let stop: (() => void) | undefined;

async function flush() {
	for (let i = 0; i < 5; i++) {
		await Promise.resolve();
	}
}

beforeEach(() => {
	process.env.VITE_RYU_SURFACE = "webapp";
	localStorage.clear();
	syncCalls.length = 0;
	syncResult = () => Promise.resolve({});
	active = localNode;
	state = { activeNodeOnline: null, getActiveNode: () => active };
});

afterEach(() => {
	stop?.();
	stop = undefined;
	listeners.clear();
	localStorage.clear();
	if (previousSurface === undefined) {
		Reflect.deleteProperty(process.env, "VITE_RYU_SURFACE");
	} else {
		process.env.VITE_RYU_SURFACE = previousSurface;
	}
});

test("pending choices go to the active node once it comes online", async () => {
	recordBrowserPrivacyChoice("analytics", false);
	stop = startPendingPrivacySync(store, sync);
	expect(syncCalls).toEqual([]);

	publish({ activeNodeOnline: false });
	expect(syncCalls).toEqual([]);

	publish({ activeNodeOnline: true });
	expect(syncCalls).toEqual([{ url: localNode.url, token: "local-token" }]);

	// Further store updates while the same node stays online do not resend.
	await flush();
	publish({ activeNodeOnline: true });
	expect(syncCalls).toHaveLength(1);
});

test("nothing pending means no writes", () => {
	stop = startPendingPrivacySync(store, sync);
	publish({ activeNodeOnline: true });
	expect(syncCalls).toEqual([]);
});

test("a refusing node is retried only after it reconnects or another node is active", async () => {
	recordBrowserPrivacyChoice("crashes", false);
	syncResult = () => Promise.resolve({ crashes: false });
	stop = startPendingPrivacySync(store, sync);
	publish({ activeNodeOnline: true }, cloudNode);
	await flush();
	publish({ activeNodeOnline: true }, cloudNode);
	expect(syncCalls).toEqual([{ url: cloudNode.url, token: null }]);

	publish({ activeNodeOnline: null }, localNode);
	publish({ activeNodeOnline: true }, localNode);
	await flush();
	expect(syncCalls.map((call) => call.url)).toEqual([
		cloudNode.url,
		localNode.url,
	]);
});

test("a failed sync is swallowed", async () => {
	recordBrowserPrivacyChoice("export", true);
	syncResult = () => Promise.reject(new Error("offline"));
	stop = startPendingPrivacySync(store, sync);
	publish({ activeNodeOnline: true });
	await flush();
	expect(syncCalls).toHaveLength(1);
});

test("the desktop build never starts the sync", () => {
	Reflect.deleteProperty(process.env, "VITE_RYU_SURFACE");
	recordBrowserPrivacyChoice("analytics", false);
	stop = startPendingPrivacySync(store, sync);
	publish({ activeNodeOnline: true });
	expect(syncCalls).toEqual([]);
	expect(listeners.size).toBe(0);
});
