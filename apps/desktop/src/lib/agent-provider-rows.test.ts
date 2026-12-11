import { describe, expect, test } from "bun:test";
import type { AgentCatalogEntry } from "@/src/lib/api/agents.ts";
import {
	buildProviderEntries,
	canSetUp,
	catalogStateOf,
	type ProviderSetup,
	providerEngineId,
	providerStatusOf,
	rowStateOf,
} from "./agent-provider-rows.ts";

function agent(
	id: string,
	name: string,
	flags: Partial<AgentCatalogEntry> = {}
): AgentCatalogEntry {
	return {
		added: false,
		available: true,
		bridgeVersionStatus: null,
		description: null,
		detected: false,
		engine: null,
		gatewayBypass: false,
		iconUrl: null,
		id,
		installedBridgeVersion: null,
		installedVersion: null,
		installHint: null,
		latestBridgeVersion: null,
		latestVersion: null,
		name,
		recommended: false,
		registryId: null,
		transport: "acp",
		versionStatus: null,
		...flags,
	};
}

// Two ready, two found on this computer, three not installed, one blocked by
// the organization, one with no build for this computer. Catalog order is
// deliberately not display order.
const CATALOG: AgentCatalogEntry[] = [
	agent("acp:opencode", "opencode"),
	agent("acp:cursor", "Cursor", { available: false, detected: true }),
	agent("ryu", "Ryu", { added: true, detected: null, recommended: true }),
	agent("acp:codex", "Codex", { detected: true }),
	agent("acp:devin", "Devin", { available: false }),
	agent("acp:goose", "Goose"),
	agent("acp:claude", "Claude Code", { added: true, detected: true }),
	agent("jay-jr", "Jay Jr.", { added: true, detected: null }),
	agent("acp:gemini", "Gemini CLI", { detected: true }),
	agent("acp:qwen", "Qwen Code", { detected: null }),
];
const BLOCKED = new Set(["acp:cursor"]);
const ROSTER = [
	{ id: "acp:pi", label: "Ryu" },
	{ id: "acp:claude", label: "Claude Code" },
];

const entries = () =>
	buildProviderEntries({
		blockedIds: BLOCKED,
		catalog: CATALOG,
		roster: ROSTER,
	});

describe("provider rows from the catalog", () => {
	test("ready first, then found on this computer, then the rest, one row per engine", () => {
		expect(
			entries().map((entry) => [entry.engineId, entry.name, entry.state])
		).toEqual([
			["acp:pi", "Ryu", "ready"],
			["acp:claude", "Claude Code", "ready"],
			["acp:codex", "Codex", "found"],
			["acp:gemini", "Gemini CLI", "found"],
			["acp:opencode", "opencode", "not-installed"],
			["acp:goose", "Goose", "not-installed"],
			["acp:qwen", "Qwen Code", "not-installed"],
			["acp:cursor", "Cursor", "blocked"],
			["acp:devin", "Devin", "unavailable"],
		]);
	});

	test("Ryu and the bots on its engine are one row that installs nothing", () => {
		expect(providerEngineId("ryu")).toBe("acp:pi");
		expect(providerEngineId("jay-jr")).toBe("acp:pi");
		expect(providerEngineId("acp:claude")).toBe("acp:claude");
		const ryu = entries().filter((entry) => entry.engineId === "acp:pi");
		expect(ryu).toHaveLength(1);
		expect(ryu[0]?.entry?.id).toBe("ryu");
		expect(canSetUp("ready")).toBe(false);
	});

	test("the install route takes the catalog id of the row", () => {
		const byEngine = new Map(
			entries().map((entry) => [entry.engineId, entry.installId])
		);
		expect(byEngine.get("acp:codex")).toBe("acp:codex");
		expect(byEngine.get("acp:goose")).toBe("acp:goose");
	});

	test("a block or a missing build wins over a CLI found on this computer", () => {
		const cursor = agent("acp:cursor", "Cursor", {
			available: false,
			detected: true,
		});
		expect(catalogStateOf(cursor, BLOCKED)).toBe("blocked");
		expect(catalogStateOf(cursor, new Set())).toBe("unavailable");
		expect(canSetUp("blocked")).toBe(false);
		expect(canSetUp("unavailable")).toBe(false);
		expect(canSetUp("found")).toBe(true);
		expect(canSetUp("not-installed")).toBe(true);
	});

	test("an agent blocked after it was added says so, and Ryu never does", () => {
		const blocked = buildProviderEntries({
			blockedIds: new Set(["acp:claude", "acp:pi", "jay-jr"]),
			catalog: [...CATALOG, agent("acp:pi", "Pi", { detected: true })],
			roster: ROSTER,
		});
		const state = (id: string) =>
			blocked.find((entry) => entry.engineId === id)?.state;
		expect(state("acp:claude")).toBe("blocked");
		expect(state("acp:pi")).toBe("ready");
	});

	test("the roster shows before the catalog answers", () => {
		expect(
			buildProviderEntries({
				blockedIds: new Set(),
				catalog: [],
				roster: ROSTER,
			}).map((entry) => [entry.engineId, entry.state, entry.entry])
		).toEqual([
			["acp:pi", "ready", null],
			["acp:claude", "ready", null],
		]);
	});
});

describe("row state while a setup runs", () => {
	const codex = () => entries().find((entry) => entry.engineId === "acp:codex");

	test("a running or failed setup replaces the catalog word until ready", () => {
		const entry = codex();
		expect(entry).toBeDefined();
		if (!entry) {
			return;
		}
		expect(rowStateOf(entry, undefined)).toBe("found");
		expect(rowStateOf(entry, { phase: "running" })).toBe("setting-up");
		expect(rowStateOf(entry, { phase: "failed", reason: null })).toBe("failed");
		expect(rowStateOf({ ...entry, state: "ready" }, { phase: "running" })).toBe(
			"ready"
		);
	});
});

describe("status of the chosen provider", () => {
	const status = (
		chosenId: string,
		options: {
			catalogLoading?: boolean;
			justReadyId?: string | null;
			mayInstall?: boolean;
			readyIds?: string[];
			setups?: [string, ProviderSetup][];
		} = {}
	) =>
		providerStatusOf({
			catalogLoading: options.catalogLoading ?? false,
			chosenId,
			entries: entries(),
			justReadyId: options.justReadyId ?? null,
			mayInstall: options.mayInstall ?? true,
			readyIds: new Set(options.readyIds ?? ROSTER.map((item) => item.id)),
			setups: new Map(options.setups ?? []),
		});

	test("nothing to say about a ready provider, the custom command or no choice", () => {
		expect(status("acp:claude")).toBeNull();
		expect(status("")).toBeNull();
	});

	test("a provider this editor just set up says it is ready", () => {
		expect(status("acp:claude", { justReadyId: "acp:claude" })).toEqual({
			kind: "ready",
			name: "Claude Code",
			reason: null,
		});
	});

	test("a provider the catalog marks added waits for the roster before it is ready", () => {
		// Saving checks the roster, so the line does not say Ready before it.
		expect(status("acp:claude", { readyIds: ["acp:pi"] })).toEqual({
			kind: "setting-up",
			name: "Claude Code",
			reason: null,
		});
		expect(
			status("acp:claude", {
				justReadyId: "acp:claude",
				readyIds: ["acp:pi"],
			})?.kind
		).toBe("setting-up");
	});

	test("a provider that is not added names its state", () => {
		expect(status("acp:codex")?.kind).toBe("found");
		expect(status("acp:goose")?.kind).toBe("not-installed");
		expect(status("acp:cursor")?.kind).toBe("blocked");
		expect(status("acp:devin")?.kind).toBe("unavailable");
	});

	test("a running setup, then its failure with Core's reason", () => {
		expect(
			status("acp:goose", { setups: [["acp:goose", { phase: "running" }]] })
		).toEqual({ kind: "setting-up", name: "Goose", reason: null });
		expect(
			status("acp:goose", {
				setups: [["acp:goose", { phase: "failed", reason: "disk full" }]],
			})
		).toEqual({ kind: "failed", name: "Goose", reason: "disk full" });
	});

	test("without the install permission the line asks for an admin, whatever happened before", () => {
		expect(status("acp:goose", { mayInstall: false })?.kind).toBe("ask-admin");
		expect(
			status("acp:goose", {
				mayInstall: false,
				setups: [["acp:goose", { phase: "failed", reason: "403" }]],
			})?.kind
		).toBe("ask-admin");
		// A blocked row says the block, not the missing permission.
		expect(status("acp:cursor", { mayInstall: false })?.kind).toBe("blocked");
	});

	test("an engine the node does not list waits for the catalog, then is unavailable", () => {
		expect(status("acp:gone", { catalogLoading: true })).toEqual({
			kind: "checking",
			name: "acp:gone",
			reason: null,
		});
		expect(status("acp:gone")?.kind).toBe("unavailable");
	});
});
