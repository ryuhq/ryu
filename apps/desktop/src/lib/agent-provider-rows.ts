// apps/desktop/src/lib/agent-provider-rows.ts
//
// The engine list of the bot editor, as data. It joins Core's agent catalog
// (`GET /api/agents/catalog`: every agent, with `added`, `detected`,
// `available`) with the node's roster of added agents and turns each agent
// into one row with one state. Pure: no fetch, no React, and no way to start
// an install from here. `useAgentProviderSetup` owns the one install call.

import { runsOnRyuEngine } from "@/src/lib/agent-engine.ts";
import type { AgentCatalogEntry } from "@/src/lib/api/agents.ts";

/** What the catalog says about a provider, as the one word its row shows. */
export type ProviderCatalogState =
	| "ready"
	| "found"
	| "not-installed"
	| "blocked"
	| "unavailable";

/** A catalog state, or what a setup started from this editor is doing. */
export type ProviderRowState = ProviderCatalogState | "setting-up" | "failed";

/** One provider of the engine list. */
export interface ProviderEntry {
	/** The engine id the editor stores for a bot (`acp:pi` for Ryu). */
	engineId: string;
	/** The catalog row, for its logo. Null for a roster agent with no row. */
	entry: AgentCatalogEntry | null;
	/** The catalog id the install route takes. */
	installId: string;
	name: string;
	state: ProviderCatalogState;
}

/** A setup this editor started for one provider. */
export type ProviderSetup =
	| { phase: "running" }
	| { phase: "failed"; reason: string | null };

/** Display order of the states: usable now, found here, then the rest. */
const STATE_ORDER: readonly ProviderCatalogState[] = [
	"ready",
	"found",
	"not-installed",
	"blocked",
	"unavailable",
];

/** The engine Ryu and the built-in bots on Ryu's engine share. */
const RYU_ENGINE_ID = "acp:pi";

/** The engine id the editor stores for a catalog agent, as
 *  `agentEngineOptionId` has it for the roster. */
export function providerEngineId(catalogId: string): string {
	return catalogId === "ryu" || runsOnRyuEngine(catalogId)
		? RYU_ENGINE_ID
		: catalogId;
}

/**
 * The state of one catalog agent. An organization block is said first, also
 * for an agent that was added before the block. A blocked or unavailable
 * agent stays so even when its CLI is on this computer: neither can be set up
 * from the editor.
 */
export function catalogStateOf(
	entry: AgentCatalogEntry,
	blockedIds: ReadonlySet<string>
): ProviderCatalogState {
	if (blockedIds.has(entry.id)) {
		return "blocked";
	}
	if (entry.added) {
		return "ready";
	}
	if (!entry.available) {
		return "unavailable";
	}
	return entry.detected === true ? "found" : "not-installed";
}

/**
 * Every provider of the engine list, in display order: ready, found on this
 * computer, then the rest. A provider is ready when it is in the roster of
 * added agents (`GET /api/agents`, which is also what saving a bot checks) or
 * the catalog marks it added.
 *
 * `roster` lists the added agents by engine id and name, so they show before
 * the catalog has answered, and when it does not answer at all.
 */
export function buildProviderEntries({
	blockedIds,
	catalog,
	roster,
}: {
	blockedIds: ReadonlySet<string>;
	catalog: readonly AgentCatalogEntry[];
	roster: readonly { id: string; label: string }[];
}): ProviderEntry[] {
	const byEngine = new Map<string, ProviderEntry>();
	// Roster first: the names the editor has always shown ("Ryu" for `acp:pi`).
	for (const option of roster) {
		if (!byEngine.has(option.id)) {
			byEngine.set(option.id, {
				engineId: option.id,
				entry: null,
				installId: option.id,
				name: option.label,
				state: "ready",
			});
		}
	}
	for (const entry of catalog) {
		const engineId = providerEngineId(entry.id);
		const known = byEngine.get(engineId);
		if (known) {
			// One row per engine. A ready row keeps its roster name and takes the
			// logo of the first catalog agent on that engine (Ryu for `acp:pi`).
			if (known.entry === null) {
				known.entry = entry;
			}
			// The same agent, blocked after it was added: say so in its row. The
			// shared Ryu engine is never marked by a block on another agent.
			if (
				engineId !== RYU_ENGINE_ID &&
				entry.id === engineId &&
				blockedIds.has(entry.id)
			) {
				known.state = "blocked";
			}
			continue;
		}
		byEngine.set(engineId, {
			engineId,
			entry,
			installId: entry.id,
			name: entry.name,
			state: catalogStateOf(entry, blockedIds),
		});
	}
	const entries = [...byEngine.values()];
	// A stable sort: within one state the roster and catalog order is kept.
	return entries.sort(
		(a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state)
	);
}

/** Whether a pick of this provider may start a setup at all. */
export function canSetUp(state: ProviderCatalogState): boolean {
	return state === "found" || state === "not-installed";
}

/** The state a row shows: a running or failed setup wins until it is ready. */
export function rowStateOf(
	entry: ProviderEntry,
	setup: ProviderSetup | undefined
): ProviderRowState {
	if (entry.state === "ready" || !setup) {
		return entry.state;
	}
	return setup.phase === "running" ? "setting-up" : "failed";
}

/** What the line under the engine list says about the chosen provider. */
export type ProviderStatusKind =
	| "ask-admin"
	| "blocked"
	| "checking"
	| "failed"
	| "found"
	| "not-installed"
	| "ready"
	| "setting-up"
	| "unavailable";

export interface ProviderStatus {
	kind: ProviderStatusKind;
	name: string;
	/** Why a setup failed, in Core's words. */
	reason: string | null;
}

/**
 * The status of the bot's chosen provider, or null when there is nothing to
 * say (a ready provider this editor did not just set up, the custom command,
 * or no choice yet).
 *
 * `mayInstall` is false only when the node answered that this user may not
 * install; `catalogLoading` is true until the catalog has answered once.
 * `readyIds` is the roster of added agents, which saving a bot checks: a
 * provider the catalog already marks added but the roster does not list yet
 * is still being set up.
 */
export function providerStatusOf({
	catalogLoading,
	chosenId,
	entries,
	justReadyId,
	mayInstall,
	readyIds,
	setups,
}: {
	catalogLoading: boolean;
	chosenId: string;
	entries: readonly ProviderEntry[];
	justReadyId: string | null;
	mayInstall: boolean;
	readyIds: ReadonlySet<string>;
	setups: ReadonlyMap<string, ProviderSetup>;
}): ProviderStatus | null {
	if (!chosenId) {
		return null;
	}
	const entry = entries.find((candidate) => candidate.engineId === chosenId);
	if (!entry) {
		// Not in the roster and not in the catalog: wait for the catalog, then
		// say it cannot run here. The name is the stored engine id.
		return {
			kind: catalogLoading ? "checking" : "unavailable",
			name: chosenId,
			reason: null,
		};
	}
	const status = (kind: ProviderStatusKind, reason: string | null = null) => ({
		kind,
		name: entry.name,
		reason,
	});
	if (entry.state === "ready") {
		if (!readyIds.has(chosenId)) {
			return status("setting-up");
		}
		return justReadyId === chosenId ? status("ready") : null;
	}
	if (entry.state === "blocked" || entry.state === "unavailable") {
		return status(entry.state);
	}
	const setup = setups.get(chosenId);
	if (setup?.phase === "running") {
		return status("setting-up");
	}
	if (!mayInstall) {
		return status("ask-admin");
	}
	if (setup?.phase === "failed") {
		return status("failed", setup.reason);
	}
	return status(entry.state);
}
