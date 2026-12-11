// apps/desktop/src/lib/acp-selections.ts
//
// Per-agent persistence of the user's ACP session-control choices, permission
// mode, reasoning-effort / config-option values, and model. Mirrors the
// per-agent model selection in `models.ts`: the choice is sticky across
// restarts and re-sent on every turn (Core re-applies it to that turn's session,
// since ACP sessions are per-turn). The agent itself owns nothing here; these
// are local "last used" hints keyed by agent id.

import { isNativeObjectLike } from "@ryu/ui/lib/native-primitive-observation.ts";
import { z } from "zod";

const selectionEntriesSchema = z.array(z.tuple([z.string(), z.string()]));

function parseSelections<StoredInput>(value: StoredInput) {
	if (!isNativeObjectLike(value) || Array.isArray(value)) {
		throw new Error("Invalid stored ACP selection map");
	}
	return Object.fromEntries(
		selectionEntriesSchema.parse(Object.entries(new Object(value)))
	);
}

type AcpSelections = ReturnType<typeof parseSelections>;

function parseConfigSelections<StoredInput>(value: StoredInput) {
	if (!isNativeObjectLike(value) || Array.isArray(value)) {
		throw new Error("Invalid stored ACP config map");
	}
	return Object.fromEntries(
		Object.entries(new Object(value)).map(
			([agentId, selections]) => [agentId, parseSelections(selections)] as const
		)
	);
}

const MODE_KEY = "ryu_acp_mode";
const CONFIG_KEY = "ryu_acp_config";
const MODEL_KEY = "ryu_acp_model";

function readMap(key: string): AcpSelections {
	try {
		const raw = localStorage.getItem(key);
		return raw ? parseSelections(JSON.parse(raw)) : {};
	} catch {
		// Blocked storage or a corrupt map: no remembered choice, so the agent's
		// own default applies, and the next pick rewrites the map.
		return {};
	}
}

function writeMap(key: string, map: AcpSelections): void {
	try {
		localStorage.setItem(key, JSON.stringify(map));
	} catch {
		// Storage unavailable: the selection simply won't persist this session.
	}
}

/** The permission mode last picked for this agent, or null. */
export function getAcpMode(agentId: string | null): string | null {
	if (!agentId) {
		return null;
	}
	const selections = readMap(MODE_KEY);
	return Object.hasOwn(selections, agentId) ? selections[agentId] : null;
}

export function setAcpMode(
	agentId: string,
	modeId: string,
	origin: AcpSelectionOrigin = null
): void {
	const map = readMap(MODE_KEY);
	const changed = !Object.hasOwn(map, agentId) || map[agentId] !== modeId;
	map[agentId] = modeId;
	writeMap(MODE_KEY, map);
	if (changed) {
		emit({ agentId, configId: null, origin, value: modeId });
	}
}

/** The model last picked for this agent over ACP, or null. */
export function getAcpModel(agentId: string | null): string | null {
	if (!agentId) {
		return null;
	}
	const selections = readMap(MODEL_KEY);
	return Object.hasOwn(selections, agentId) ? selections[agentId] : null;
}

export function setAcpModel(agentId: string, modelId: string): void {
	const map = readMap(MODEL_KEY);
	map[agentId] = modelId;
	writeMap(MODEL_KEY, map);
}

/**
 * Config-option selections for an agent as `{ configId: valueId }` (e.g. a
 * reasoning-effort selector). Stored as a nested map keyed by agent id.
 */
export function getAcpConfig(agentId: string | null): AcpSelections {
	if (!agentId) {
		return {};
	}
	try {
		const raw = localStorage.getItem(CONFIG_KEY);
		const all = raw ? parseConfigSelections(JSON.parse(raw)) : {};
		return Object.hasOwn(all, agentId) ? all[agentId] : {};
	} catch {
		// Blocked storage or a corrupt map: no remembered config, so the agent's
		// own defaults apply.
		return {};
	}
}

export function setAcpConfigValue(
	agentId: string,
	configId: string,
	valueId: string,
	origin: AcpSelectionOrigin = null
): void {
	let changed = false;
	try {
		const raw = localStorage.getItem(CONFIG_KEY);
		const all = raw ? parseConfigSelections(JSON.parse(raw)) : {};
		const previous = Object.hasOwn(all, agentId) ? all[agentId] : {};
		changed =
			!Object.hasOwn(previous, configId) || previous[configId] !== valueId;
		all[agentId] = { ...previous, [configId]: valueId };
		localStorage.setItem(CONFIG_KEY, JSON.stringify(all));
	} catch {
		// Storage unavailable or a corrupt stored map: the selection won't
		// persist, and the agent's own default applies next time.
		return;
	}
	if (changed) {
		emit({ agentId, configId, origin, value: valueId });
	}
}

// ── Change notices ───────────────────────────────────────────────────────────
//
// The access pick is set in the agent editor (Permissions tab) while a chat with
// the same agent can stay mounted in another tab, and an agent can change its
// own mode in a chat while the editor is open. Every holder of these picks keeps
// its own React state, seeded from storage once, so a holder needs to hear that
// a stored permission mode or config value changed under it. Nothing new is
// stored for this: a notice is sent only when a write changed the stored value,
// and a write made in another window is read off the `storage` event of the two
// keys above. The model pick sends no notice (no holder needs one).

/** Who wrote. A holder passes its own token and skips notices that carry it.
 *  `null` for a write with no token, and for a write made in another window. */
export type AcpSelectionOrigin = object | null;

export interface AcpSelectionChange {
	agentId: string;
	/** The config option whose value changed, or null for the permission mode. */
	configId: string | null;
	origin: AcpSelectionOrigin;
	/** The value now stored. */
	value: string;
}

type AcpSelectionListener = (change: AcpSelectionChange) => void;

const listeners = new Set<AcpSelectionListener>();

function emit(change: AcpSelectionChange): void {
	for (const listener of [...listeners]) {
		listener(change);
	}
}

function storedModes(raw: string | null): AcpSelections {
	try {
		return raw ? parseSelections(JSON.parse(raw)) : {};
	} catch {
		return {};
	}
}

function storedConfigs(raw: string | null): Record<string, AcpSelections> {
	try {
		return raw ? parseConfigSelections(JSON.parse(raw)) : {};
	} catch {
		return {};
	}
}

/** The pairs of `after` that `before` does not hold with the same value. */
function changedPairs(
	before: AcpSelections,
	after: AcpSelections
): [string, string][] {
	return Object.entries(after).filter(
		([key, value]) => !Object.hasOwn(before, key) || before[key] !== value
	);
}

/** Another window of this app wrote one of the two keys. */
function handleStorageEvent(event: StorageEvent): void {
	if (event.key === MODE_KEY) {
		const changed = changedPairs(
			storedModes(event.oldValue),
			storedModes(event.newValue)
		);
		for (const [agentId, value] of changed) {
			emit({ agentId, configId: null, origin: null, value });
		}
		return;
	}
	if (event.key !== CONFIG_KEY) {
		return;
	}
	const before = storedConfigs(event.oldValue);
	for (const [agentId, selections] of Object.entries(
		storedConfigs(event.newValue)
	)) {
		const changed = changedPairs(
			Object.hasOwn(before, agentId) ? before[agentId] : {},
			selections
		);
		for (const [configId, value] of changed) {
			emit({ agentId, configId, origin: null, value });
		}
	}
}

/**
 * Hear every change of a stored permission mode or config value, whoever made
 * it. Returns the unsubscribe function.
 */
export function subscribeAcpSelections(
	listener: AcpSelectionListener
): () => void {
	if (listeners.size === 0 && typeof window !== "undefined") {
		window.addEventListener("storage", handleStorageEvent);
	}
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
		if (listeners.size === 0 && typeof window !== "undefined") {
			window.removeEventListener("storage", handleStorageEvent);
		}
	};
}
