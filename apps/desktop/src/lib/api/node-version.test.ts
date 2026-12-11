import { afterEach, expect, mock, test } from "bun:test";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import type {
	CheckForUpdateOptions,
	UpdateCheck,
	VersionInfo,
} from "@/src/lib/api/update.ts";

const target: ApiTarget = { token: "node-token", url: "http://node.test" };

const info: VersionInfo = {
	components: [],
	platform: "linux-x86_64",
	ryu_version: "1.0.0",
};

const verdict: UpdateCheck = {
	asset: null,
	channel: "stable",
	current: "1.0.0",
	html_url: null,
	latest: "1.1.0",
	notes: null,
	update_available: true,
};

interface Read {
	kind: "check" | "version";
	options?: CheckForUpdateOptions;
	signal?: AbortSignal;
	target: ApiTarget;
}

const reads: Read[] = [];
let readVersion: () => Promise<VersionInfo> = () => Promise.resolve(info);

mock.module("@/src/lib/api/update.ts", () => ({
	checkForUpdate: (node: ApiTarget, options?: CheckForUpdateOptions) => {
		reads.push({ kind: "check", options, target: node });
		return Promise.resolve(verdict);
	},
	getVersionInfo: (node: ApiTarget, signal?: AbortSignal) => {
		reads.push({ kind: "version", signal, target: node });
		return readVersion();
	},
}));

const { fetchNodeVersion } = await import("./node-version.ts");

afterEach(() => {
	reads.length = 0;
	readVersion = () => Promise.resolve(info);
});

test("reads the version and the verdict of the same node", async () => {
	const { signal } = new AbortController();
	const snapshot = await fetchNodeVersion(target, { clamp: true, signal });

	expect(snapshot).toEqual({ check: verdict, info });
	expect(reads.map((read) => read.kind).sort()).toEqual(["check", "version"]);
	expect(reads.every((read) => read.target === target)).toBe(true);
	// One signal cancels both reads, and the window clamp reaches the check.
	const check = reads.find((read) => read.kind === "check");
	const version = reads.find((read) => read.kind === "version");
	expect(check?.options).toEqual({ clamp: true, signal });
	expect(version?.signal).toBe(signal);
});

test("keeps the verdict when the node has no version route", async () => {
	readVersion = () => Promise.reject(new Error("404"));
	const snapshot = await fetchNodeVersion(target);

	expect(snapshot.info).toBeNull();
	expect(snapshot.check).toBe(verdict);
});

test("starts both reads at once, not one after the other", () => {
	// A version read that never answers must not hold the update check back.
	readVersion = () =>
		new Promise<VersionInfo>(() => {
			// Never settles.
		});
	fetchNodeVersion(target).catch(() => undefined);

	expect(reads.map((read) => read.kind).sort()).toEqual(["check", "version"]);
});
