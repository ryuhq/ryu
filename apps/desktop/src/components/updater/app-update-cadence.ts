// When the desktop looks for, downloads, and installs app updates on its own.
//
// Pure decisions only, so each rule is unit-tested without timers or Tauri:
//
//   - Background checks run at launch, then every 4 hours while the app runs.
//     Window focus and waking the machine check again when the last check is
//     more than 4 hours old. A one-minute heartbeat compares wall-clock time, so
//     a laptop that slept through the 4-hour mark checks as soon as it wakes.
//   - A failed download retries after 30 s, 2 min and 10 min, then waits for
//     the next 4-hourly check. Preparation is atomic on the native side: the
//     artifact is only committed after its signature verifies, so a failed or
//     interrupted download never leaves a file that could be installed.
//   - An update restart never stops Core under running local work. While local
//     chats, agent runs or workflows run, the restart waits and polls every 15 s.
//   - At launch, a prepared, verified, newer update installs right away when
//     nothing is running, unless the user booked it for the quiet hour. Each
//     version gets one silent launch attempt: if that build rolled back, the
//     next launch offers the restart instead of trying again on every start.

import { isNewerVersion } from "@/src/lib/app-version.ts";

export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
/** How often the open app compares the clock against the last check. */
export const UPDATE_HEARTBEAT_MS = 60 * 1000;
/** How often a waiting restart asks whether local work has finished. */
export const BUSY_POLL_MS = 15 * 1000;
/** Delays before the first, second and third automatic download retry. */
export const DOWNLOAD_RETRY_DELAYS_MS: readonly number[] = [
	30 * 1000,
	2 * 60 * 1000,
	10 * 60 * 1000,
];

/**
 * Whether a background check should run now. `lastCheckAt` is the epoch
 * milliseconds of the last check this session, or `null` before the first.
 * A clock that moved backwards (a manual change) counts as due, so it cannot
 * stall checks for hours.
 */
export function isUpdateCheckDue(
	lastCheckAt: number | null,
	now: number
): boolean {
	if (lastCheckAt === null || now < lastCheckAt) {
		return true;
	}
	return now - lastCheckAt >= UPDATE_CHECK_INTERVAL_MS;
}

/**
 * The delay before retrying a download that failed `failures` times in a row,
 * or `null` once the automatic retries are used up (the next 4-hourly check
 * tries again).
 */
export function downloadRetryDelay(failures: number): number | null {
	if (!Number.isInteger(failures) || failures < 1) {
		return null;
	}
	return DOWNLOAD_RETRY_DELAYS_MS[failures - 1] ?? null;
}

export type InstallGate =
	| { kind: "install" }
	| { activeRuns: number; kind: "wait" };

/** Restart now, or wait because local work is running. */
export function installGate(activeRuns: number): InstallGate {
	return activeRuns > 0 ? { activeRuns, kind: "wait" } : { kind: "install" };
}

export interface LaunchApplyInput {
	/** Local chats, agent runs and workflows running now. */
	activeRuns: number;
	/** The running app's version, `null` when unknown. */
	appVersion: string | null;
	/** The version a previous launch already tried to install silently. */
	attemptedVersion: string | null;
	/** A quiet-hour booking that is not due yet, if any. */
	bookedVersion: string | null;
	/** The prepared, verified update, if any. */
	preparedVersion: string | null;
}

/**
 * Whether launch should install the prepared update silently right away.
 * Busy launches fall through to the normal check, which offers the restart.
 */
export function shouldInstallAtLaunch({
	activeRuns,
	appVersion,
	attemptedVersion,
	bookedVersion,
	preparedVersion,
}: LaunchApplyInput): boolean {
	if (!preparedVersion || preparedVersion === attemptedVersion) {
		return false;
	}
	// The native side clears a prepared build that is not newer; this keeps a
	// stale snapshot from starting an install that would only be refused.
	if (appVersion && !isNewerVersion(appVersion, preparedVersion)) {
		return false;
	}
	// "Install later" is a promise not to touch the machine before the quiet
	// hour. A booking that is due was already installed before this runs.
	if (bookedVersion !== null) {
		return false;
	}
	return installGate(activeRuns).kind === "install";
}
