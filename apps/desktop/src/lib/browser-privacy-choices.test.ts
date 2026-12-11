import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

const nodeWrites: Array<{ key: string; url: string; value: boolean }> = [];
const nodeWriter =
	(key: string) =>
	(target: { url: string }, value: boolean): Promise<boolean> => {
		nodeWrites.push({ key, url: target.url, value });
		return Promise.resolve(value);
	};

mock.module("@/src/lib/api/preferences.ts", () => ({
	setProductAnalyticsEnabled: nodeWriter("product-analytics-enabled"),
	setCommunityStatsEnabled: nodeWriter("community-stats-enabled"),
	setCrashReportsEnabled: nodeWriter("crash-reports-enabled"),
	setDiagnosticsExportEnabled: nodeWriter("diagnostics-export-enabled"),
}));

const {
	BROWSER_PRIVACY_KEYS,
	DEFAULT_PRIVACY_CHOICES,
	hasPendingPrivacyChoices,
	isWebSurface,
	PENDING_PRIVACY_KEY,
	readBrowserPrivacyChoices,
	readPendingPrivacyChoices,
	recordBrowserPrivacyChoice,
	syncPendingPrivacyChoices,
} = await import("./browser-privacy-choices.ts");

const target = { url: "http://127.0.0.1:7980", token: null, userJwt: null };
const previousSurface = process.env.VITE_RYU_SURFACE;

beforeEach(() => {
	localStorage.clear();
	nodeWrites.length = 0;
});

afterEach(() => {
	localStorage.clear();
	if (previousSurface === undefined) {
		Reflect.deleteProperty(process.env, "VITE_RYU_SURFACE");
	} else {
		process.env.VITE_RYU_SURFACE = previousSurface;
	}
});

test("isWebSurface follows the build surface", () => {
	process.env.VITE_RYU_SURFACE = "webapp";
	expect(isWebSurface()).toBe(true);
	Reflect.deleteProperty(process.env, "VITE_RYU_SURFACE");
	expect(isWebSurface()).toBe(false);
});

test("an empty browser reads the consent defaults", () => {
	expect(readBrowserPrivacyChoices()).toEqual({ ...DEFAULT_PRIVACY_CHOICES });
	expect(DEFAULT_PRIVACY_CHOICES).toEqual({
		analytics: true,
		community: true,
		crashes: true,
		export: false,
	});
	expect(hasPendingPrivacyChoices()).toBe(false);
});

test("choices share the analytics and crash gate mirrors", () => {
	expect(BROWSER_PRIVACY_KEYS.analytics).toBe("ryu:product-analytics-enabled");
	expect(BROWSER_PRIVACY_KEYS.crashes).toBe("ryu:crash-reports-enabled");
	localStorage.setItem("ryu:product-analytics-enabled", "false");
	localStorage.setItem(BROWSER_PRIVACY_KEYS.export, "true");
	localStorage.setItem(BROWSER_PRIVACY_KEYS.community, "garbage");
	expect(readBrowserPrivacyChoices()).toEqual({
		analytics: false,
		community: true,
		crashes: true,
		export: true,
	});
});

test("recording a choice stores it and queues it for a node", () => {
	recordBrowserPrivacyChoice("community", false);
	recordBrowserPrivacyChoice("export", true);
	expect(localStorage.getItem(BROWSER_PRIVACY_KEYS.community)).toBe("false");
	expect(readPendingPrivacyChoices()).toEqual({
		community: false,
		export: true,
	});
	// A value a node already accepted refreshes the mirror and leaves the queue.
	recordBrowserPrivacyChoice("export", false, { pending: false });
	expect(localStorage.getItem(BROWSER_PRIVACY_KEYS.export)).toBe("false");
	expect(readPendingPrivacyChoices()).toEqual({ community: false });
});

test("a malformed queue reads as empty", () => {
	localStorage.setItem(PENDING_PRIVACY_KEY, "{not json");
	expect(readPendingPrivacyChoices()).toEqual({});
	localStorage.setItem(
		PENDING_PRIVACY_KEY,
		JSON.stringify({ analytics: "no", crashes: false, other: true })
	);
	expect(readPendingPrivacyChoices()).toEqual({ crashes: false });
});

test("sync writes every pending choice to the node and clears the queue", async () => {
	recordBrowserPrivacyChoice("analytics", false);
	recordBrowserPrivacyChoice("crashes", false);
	const left = await syncPendingPrivacyChoices(target);
	expect(left).toEqual({});
	expect(nodeWrites).toEqual([
		{ key: "product-analytics-enabled", url: target.url, value: false },
		{ key: "crash-reports-enabled", url: target.url, value: false },
	]);
	expect(localStorage.getItem(PENDING_PRIVACY_KEY)).toBeNull();
	// The browser keeps the choices it applied.
	expect(readBrowserPrivacyChoices().analytics).toBe(false);
});

test("a choice the node refuses stays pending for the next node", async () => {
	recordBrowserPrivacyChoice("analytics", false);
	recordBrowserPrivacyChoice("export", true);
	const accepted: string[] = [];
	const left = await syncPendingPrivacyChoices(target, {
		analytics: () => Promise.reject(new Error("401 Unauthorized")),
		community: () => Promise.resolve(true),
		crashes: () => Promise.resolve(true),
		export: (_target, value) => {
			accepted.push(`export=${value}`);
			return Promise.resolve(value);
		},
	});
	expect(accepted).toEqual(["export=true"]);
	expect(left).toEqual({ analytics: false });
	expect(readPendingPrivacyChoices()).toEqual({ analytics: false });
});

test("a choice changed while its write was in flight stays pending", async () => {
	recordBrowserPrivacyChoice("community", false);
	const left = await syncPendingPrivacyChoices(target, {
		analytics: () => Promise.resolve(true),
		community: () => {
			recordBrowserPrivacyChoice("community", true);
			return Promise.resolve(false);
		},
		crashes: () => Promise.resolve(true),
		export: () => Promise.resolve(true),
	});
	expect(left).toEqual({ community: true });
});

test("nothing pending means nothing is written", async () => {
	expect(await syncPendingPrivacyChoices(target)).toEqual({});
	expect(nodeWrites).toEqual([]);
});
