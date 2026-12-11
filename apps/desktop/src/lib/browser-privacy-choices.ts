// Privacy choices held in the browser while no node can store them.
//
// The web build (app.ryuhq.com) runs the desktop tree in a browser that often
// has no reachable node: the local node is not installed and the shared Ryu
// Cloud Core is not this user's node. The onboarding privacy step must still
// let the user choose and move on, so on the web the four consent choices are
// kept here and written to the node's preferences once one answers.
//
// Product analytics and crash reports reuse the localStorage mirrors their
// runtime gates already read (`analytics.ts`, `crash.ts`), so a choice made
// here takes effect at once and survives a reload. Community stats and
// diagnostics export get mirrors of the same shape. Every choice the user made
// without a node is also listed as pending until a node accepts it.

import type { ApiTarget } from "@/src/lib/api/client.ts";
import {
	setCommunityStatsEnabled,
	setCrashReportsEnabled,
	setDiagnosticsExportEnabled,
	setProductAnalyticsEnabled,
} from "@/src/lib/api/preferences.ts";

export type PrivacyChoice = "analytics" | "community" | "crashes" | "export";
export type PrivacyChoices = Record<PrivacyChoice, boolean>;
export type PrivacyChoiceWriters = Record<
	PrivacyChoice,
	(target: ApiTarget, enabled: boolean) => Promise<unknown>
>;

/** Defaults from the consent table: three opt-outs ON, diagnostics export OFF. */
export const DEFAULT_PRIVACY_CHOICES: Readonly<PrivacyChoices> = {
	analytics: true,
	community: true,
	crashes: true,
	export: false,
};

const PRIVACY_CHOICES = ["analytics", "community", "crashes", "export"] as const;

export const BROWSER_PRIVACY_KEYS: Readonly<Record<PrivacyChoice, string>> = {
	analytics: "ryu:product-analytics-enabled",
	community: "ryu:community-stats-enabled",
	crashes: "ryu:crash-reports-enabled",
	export: "ryu:diagnostics-export-enabled",
};

export const PENDING_PRIVACY_KEY = "ryu:privacy-choices-pending";

const NODE_WRITERS: PrivacyChoiceWriters = {
	analytics: setProductAnalyticsEnabled,
	community: setCommunityStatsEnabled,
	crashes: setCrashReportsEnabled,
	export: setDiagnosticsExportEnabled,
};

/** True in the web build, where no node may be reachable at all. */
export function isWebSurface(): boolean {
	return import.meta.env.VITE_RYU_SURFACE === "webapp";
}

function storage(): Storage | null {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
}

/** The choices this browser holds, falling back to the consent defaults. */
export function readBrowserPrivacyChoices(): PrivacyChoices {
	const store = storage();
	const choices = { ...DEFAULT_PRIVACY_CHOICES };
	if (!store) {
		return choices;
	}
	for (const choice of PRIVACY_CHOICES) {
		try {
			const raw = store.getItem(BROWSER_PRIVACY_KEYS[choice]);
			if (raw === "true" || raw === "false") {
				choices[choice] = raw === "true";
			}
		} catch {
			// Keep the default for an unreadable entry.
		}
	}
	return choices;
}

/** Choices made without a node that no node has accepted yet. */
export function readPendingPrivacyChoices(): Partial<PrivacyChoices> {
	const raw = storage()?.getItem(PENDING_PRIVACY_KEY);
	if (!raw) {
		return {};
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") {
			return {};
		}
		const pending: Partial<PrivacyChoices> = {};
		for (const choice of PRIVACY_CHOICES) {
			const value = (parsed as Record<string, unknown>)[choice];
			if (typeof value === "boolean") {
				pending[choice] = value;
			}
		}
		return pending;
	} catch {
		return {};
	}
}

export function hasPendingPrivacyChoices(): boolean {
	return Object.keys(readPendingPrivacyChoices()).length > 0;
}

function writePending(pending: Partial<PrivacyChoices>): void {
	const store = storage();
	if (!store) {
		return;
	}
	try {
		if (Object.keys(pending).length === 0) {
			store.removeItem(PENDING_PRIVACY_KEY);
		} else {
			store.setItem(PENDING_PRIVACY_KEY, JSON.stringify(pending));
		}
	} catch {
		// Storage full or blocked: the live gates still hold the choice.
	}
}

/**
 * Keep a choice in this browser. With `pending` it is also queued for the next
 * node that answers; without it only the mirror is refreshed (a node already
 * accepted the value).
 */
export function recordBrowserPrivacyChoice(
	choice: PrivacyChoice,
	enabled: boolean,
	{ pending = true }: { pending?: boolean } = {}
): void {
	try {
		storage()?.setItem(BROWSER_PRIVACY_KEYS[choice], String(enabled));
	} catch {
		// Storage full or blocked: the live gates still hold the choice.
	}
	const queued = readPendingPrivacyChoices();
	writePending(
		pending
			? { ...queued, [choice]: enabled }
			: withoutChoices(queued, [choice])
	);
}

/**
 * Write every pending choice to `target`'s preferences. A choice leaves the
 * queue only once the node accepted it; a failed write stays pending for the
 * next node. Returns the choices that are still pending.
 */
export async function syncPendingPrivacyChoices(
	target: ApiTarget,
	writers: PrivacyChoiceWriters = NODE_WRITERS
): Promise<Partial<PrivacyChoices>> {
	const pending = readPendingPrivacyChoices();
	const entries = PRIVACY_CHOICES.filter(
		(choice) => pending[choice] !== undefined
	);
	const results = await Promise.allSettled(
		entries.map((choice) =>
			writers[choice](target, pending[choice] as boolean)
		)
	);
	// Re-read so a choice changed while the writes were in flight is kept.
	const latest = readPendingPrivacyChoices();
	const accepted = entries.filter(
		(choice, index) =>
			results[index]?.status === "fulfilled" &&
			latest[choice] === pending[choice]
	);
	const left = withoutChoices(latest, accepted);
	writePending(left);
	return left;
}

function withoutChoices(
	choices: Partial<PrivacyChoices>,
	drop: readonly PrivacyChoice[]
): Partial<PrivacyChoices> {
	const kept: Partial<PrivacyChoices> = {};
	for (const choice of PRIVACY_CHOICES) {
		const value = choices[choice];
		if (value !== undefined && !drop.includes(choice)) {
			kept[choice] = value;
		}
	}
	return kept;
}
