// apps/desktop/src/lib/fleet-update.ts
//
// "Update all computers", as plain functions with every effect injected.
//
// The loop runs in the client, over the computers this app already holds a
// credential for. Three rules are load-bearing and are enforced HERE, not in
// the caller, so no surface can get them wrong:
//
//   1. A computer only ever receives the asset its OWN `/api/update/check`
//      returned. One computer's asset is never sent to another, whatever the
//      platforms are.
//   2. One failure never stops the rest of the run.
//   3. This computer goes last. Its update installs the app bundle and restarts
//      the app, which would cut every remote update still in flight.
//
// Ryu Cloud computers are never called (their own updater installs releases on
// a schedule), and a computer whose apply only staged a file is reported as
// "finish it there", because Core does not replace a desktop app bundle from
// another computer.
//
// Type-only imports on purpose: this module must stay free of the node store
// and of the API client, so its tests need no module mocks.

import type { ApiTarget } from "@/src/lib/api/client.ts";
import type { NodeVersionSnapshot } from "@/src/lib/api/node-version.ts";
import type {
	ApplyUpdateResult,
	ReleaseAsset,
	UpdateCheck,
} from "@/src/lib/api/update.ts";

/** How many remote computers update at the same time. */
export const FLEET_CONCURRENCY = 3;
/** How often, and how many times, a restarting computer is asked. */
export const FLEET_POLL_INTERVAL_MS = 2000;
export const FLEET_POLL_ATTEMPTS = 30;

/** Core's outcome id when Core was swapped and the Gateway was not. */
export const OUTCOME_GATEWAY_LEFT_BEHIND = "update.gateway_left_behind";

export type ComputerUpdateState =
	/** A Ryu Cloud computer with a release pending; it installs it itself. */
	| "automatic"
	/** The computer answered, but its update check failed. */
	| "check-failed"
	/** No answer yet. */
	| "checking"
	/** The apply call failed. */
	| "failed"
	/** The file was staged; a person finishes the install on that computer. */
	| "finish-there"
	/** An update exists, but the release has no asset for that platform. */
	| "no-asset"
	/** The computer did not answer. */
	| "offline"
	/** The new build is in place and runs after a restart of that computer. */
	| "restart-needed"
	| "up-to-date"
	| "update-available"
	/** The computer answers on the new version. */
	| "updated"
	| "updating"
	/** Part of a run that has not reached this computer yet. */
	| "waiting";

/** One configured computer, as the update table needs it. */
export interface FleetComputer {
	/** The answered update check itself reported a failure. */
	checkFailed: boolean;
	/** Stable identity of the row (the normalized node URL). */
	key: string;
	/** True for the computer this app runs on. */
	local: boolean;
	/** True for a Ryu Cloud computer. */
	managed: boolean;
	name: string;
	/** Null until the first read of the computer came back. */
	snapshot: NodeVersionSnapshot | null;
	target: ApiTarget;
}

/** What a run did, or is doing, to one computer. */
export interface ComputerRun {
	/** The failure text of a failed apply. */
	error?: string;
	/** Core's stable outcome id (`update.installed`, ...), when it sent one. */
	outcome?: string;
	state: ComputerUpdateState;
}

/** One row of the table. */
export interface FleetComputerView {
	/** Whether a run would act on this computer now. */
	canUpdate: boolean;
	computer: FleetComputer;
	/** The version the computer was offered, when an update exists. */
	latest: string | null;
	run: ComputerRun | null;
	state: ComputerUpdateState;
	/** The installed version, or null when unknown. */
	version: string | null;
}

/** The effects a run needs. Injected so the loop is testable without a node. */
export interface FleetUpdateDeps {
	/** Hand this computer's update to the app's own updater. */
	applyLocal: (computer: FleetComputer, check: UpdateCheck) => Promise<void>;
	/** `POST /api/update/apply` on that computer. */
	applyRemote: (
		target: ApiTarget,
		asset: ReleaseAsset
	) => Promise<ApplyUpdateResult>;
	concurrency?: number;
	pollAttempts?: number;
	pollIntervalMs?: number;
	/** The version the computer reports now. */
	readVersion: (target: ApiTarget) => Promise<string | null>;
	sleep: (ms: number) => Promise<void>;
}

/** The state a computer is in when no run touched it. */
export function restingState(computer: FleetComputer): ComputerUpdateState {
	const { snapshot } = computer;
	if (!snapshot) {
		return "checking";
	}
	const { check, info } = snapshot;
	if (info === null && check.current === "") {
		return "offline";
	}
	if (computer.checkFailed) {
		return "check-failed";
	}
	if (!check.update_available) {
		return "up-to-date";
	}
	if (computer.managed) {
		return "automatic";
	}
	// This computer updates through the app's own updater, which resolves its
	// own artifact; only a remote computer needs the asset Core offered.
	if (!(computer.local || check.asset)) {
		return "no-asset";
	}
	return "update-available";
}

/** The state the table shows, a run's result laid over the resting state. */
export function displayState(
	computer: FleetComputer,
	run: ComputerRun | null
): ComputerUpdateState {
	const resting = restingState(computer);
	if (!run) {
		return resting;
	}
	if (run.state === "waiting" || run.state === "updating") {
		return run.state;
	}
	// The computer's own answer wins over what the run remembered: once it
	// reports no pending update, the update is done however the run ended.
	if (resting === "up-to-date") {
		return run.state === "failed" ? "up-to-date" : "updated";
	}
	return run.state;
}

/** Whether a run may act on this computer now. A failed one can be retried. */
export function canUpdateComputer(
	computer: FleetComputer,
	run: ComputerRun | null
): boolean {
	if (restingState(computer) !== "update-available") {
		return false;
	}
	const shown = displayState(computer, run);
	return shown === "update-available" || shown === "failed";
}

/** The table row of one computer. */
export function viewOf(
	computer: FleetComputer,
	run: ComputerRun | null
): FleetComputerView {
	const check = computer.snapshot?.check ?? null;
	const installed = computer.snapshot?.info?.ryu_version ?? check?.current;
	return {
		canUpdate: canUpdateComputer(computer, run),
		computer,
		latest: check?.update_available && check.latest ? check.latest : null,
		run,
		state: displayState(computer, run),
		version: installed || null,
	};
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function runWith(state: ComputerUpdateState, outcome: unknown): ComputerRun {
	return typeof outcome === "string" && outcome
		? { outcome, state }
		: { state };
}

/** Run `work` over `items`, `limit` at a time. `work` must not reject. */
async function runPool<T>(
	items: readonly T[],
	limit: number,
	work: (item: T) => Promise<void>
): Promise<void> {
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const item = items[next];
			next += 1;
			if (item !== undefined) {
				await work(item);
			}
		}
	};
	const workers = Math.max(1, Math.min(limit, items.length));
	await Promise.all(Array.from({ length: workers }, worker));
}

/** Turn the apply answer of a remote computer into the row's result. */
async function settleRemote(
	computer: FleetComputer,
	latest: string,
	result: ApplyUpdateResult,
	deps: FleetUpdateDeps
): Promise<ComputerRun> {
	if (!result.applied) {
		return runWith("finish-there", result.message_id);
	}
	if (result.restart_required) {
		return runWith("restart-needed", result.message_id);
	}
	// The computer restarts by itself: wait for the new version to answer.
	const attempts = deps.pollAttempts ?? FLEET_POLL_ATTEMPTS;
	const interval = deps.pollIntervalMs ?? FLEET_POLL_INTERVAL_MS;
	for (let attempt = 0; attempt < attempts; attempt += 1) {
		await deps.sleep(interval);
		const version = await deps.readVersion(computer.target).catch(() => null);
		if (version && version.trim() === latest.trim()) {
			return runWith("updated", result.message_id);
		}
	}
	return runWith("restart-needed", result.message_id);
}

async function updateRemote(
	computer: FleetComputer,
	deps: FleetUpdateDeps,
	onRun: (key: string, run: ComputerRun | null) => void
): Promise<void> {
	const check = computer.snapshot?.check;
	// Rule 1: the asset is read from this computer's own verdict, here and
	// nowhere else.
	const asset = check?.asset;
	if (
		!(check && asset) ||
		computer.local ||
		restingState(computer) !== "update-available"
	) {
		onRun(computer.key, null);
		return;
	}
	onRun(computer.key, { state: "updating" });
	try {
		const result = await deps.applyRemote(computer.target, asset);
		onRun(
			computer.key,
			await settleRemote(computer, check.latest, result, deps)
		);
	} catch (error) {
		onRun(computer.key, { error: errorText(error), state: "failed" });
	}
}

async function updateLocal(
	computer: FleetComputer,
	deps: FleetUpdateDeps,
	onRun: (key: string, run: ComputerRun | null) => void
): Promise<void> {
	const check = computer.snapshot?.check;
	if (!check || restingState(computer) !== "update-available") {
		onRun(computer.key, null);
		return;
	}
	onRun(computer.key, { state: "updating" });
	try {
		await deps.applyLocal(computer, check);
		// The app's own updater took over; it shows its own progress and asks
		// before it restarts, so the row goes back to what the computer reports.
		onRun(computer.key, null);
	} catch (error) {
		onRun(computer.key, { error: errorText(error), state: "failed" });
	}
}

/**
 * Update the given computers, the remote ones first, a few at a time, then
 * this computer. `onRun` receives every change of a row (`null` clears the
 * row's run state). Resolves when every computer was handled and never rejects
 * for a computer's failure.
 */
export async function runFleetUpdate(
	computers: readonly FleetComputer[],
	deps: FleetUpdateDeps,
	onRun: (key: string, run: ComputerRun | null) => void
): Promise<void> {
	const remote = computers.filter((computer) => !computer.local);
	const local = computers.filter((computer) => computer.local);
	for (const computer of computers) {
		onRun(computer.key, { state: "waiting" });
	}
	await runPool(remote, deps.concurrency ?? FLEET_CONCURRENCY, (computer) =>
		updateRemote(computer, deps, onRun)
	);
	// Rule 3: only after every remote computer settled.
	for (const computer of local) {
		await updateLocal(computer, deps, onRun);
	}
}
