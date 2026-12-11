// The route and tabs to reopen after an app update restarted Ryu.
//
// Native code saves the main window frame and the route right before the update
// restart (`src-tauri/src/update_resume.rs`), and on the first launch the update
// guard admits it puts the window back and keeps the route for exactly one
// request. `loadUpdateResume` makes that request while the startup gate is still
// up, so the record is ready before the tab strip computes its first state.
// The tab strip then reopens the saved session once, whatever the "On startup"
// preference says.

import { z } from "zod";
import { invokeWhenReady } from "./tauri-ready.ts";

const updateResumeSchema = z.object({
	route: z.string().nullable().optional(),
});

export interface UpdateResume {
	route: string | null;
}

let pending: UpdateResume | null = null;

/** How long startup waits for the native record before going on without it. */
const LOAD_TIMEOUT_MS = 2000;

/** Parse the native reply; anything unexpected reads as "no record". */
export function parseUpdateResume(value: unknown): UpdateResume | null {
	if (value === null || value === undefined) {
		return null;
	}
	const parsed = updateResumeSchema.safeParse(value);
	if (!parsed.success) {
		return null;
	}
	const route = parsed.data.route;
	return { route: route?.startsWith("/") ? route : null };
}

/** Ask the native side once for the update restart's record. Never rejects. */
export async function loadUpdateResume(
	take: () => Promise<unknown> = () => invokeWhenReady("take_update_resume"),
	timeoutMilliseconds = LOAD_TIMEOUT_MS
): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<undefined>((resolve) => {
		timer = setTimeout(() => resolve(undefined), timeoutMilliseconds);
	});
	try {
		const value = await Promise.race([take(), timeout]);
		const record = parseUpdateResume(value);
		if (record) {
			pending = record;
		}
	} catch {
		// Older shells and browser hosts have no record to give.
	} finally {
		clearTimeout(timer);
	}
}

/**
 * The record for this launch, or `null`. It is cleared after the current
 * synchronous render, so React's double-invoked state initializers both see it
 * while a later remount does not reopen the session a second time.
 */
export function readUpdateResume(): UpdateResume | null {
	const record = pending;
	if (record) {
		queueMicrotask(() => {
			if (pending === record) {
				pending = null;
			}
		});
	}
	return record;
}

let currentRoute: string | null = null;

/** Remember where the main window is, for an update restart to reopen. */
export function noteUpdateResumeRoute(route: string): void {
	currentRoute = route.startsWith("/") ? route : null;
}

/** The route to reopen after an update restart, if one was noted. */
export function updateResumeRoute(): string | undefined {
	return currentRoute ?? undefined;
}

let flushSession: (() => void) | null = null;

/**
 * Let the main window's tab strip write its session synchronously before an
 * update restart (it normally coalesces writes for 150 ms). Returns the
 * unregister function.
 */
export function registerUpdateResumeFlush(flush: () => void): () => void {
	flushSession = flush;
	return () => {
		if (flushSession === flush) {
			flushSession = null;
		}
	};
}

/**
 * The route to hand the native install, after the open tabs were written, so
 * the updated app reopens exactly what is on screen now.
 */
export function prepareUpdateResume(): string | undefined {
	try {
		flushSession?.();
	} catch {
		// A failed write keeps the previous snapshot; the update goes ahead.
	}
	return updateResumeRoute();
}

/** The tab to focus after the update restart: the one showing the saved route. */
export function resumeActiveTabId(
	tabs: readonly { id: string; path: string }[],
	activeId: string,
	route: string | null
): string {
	if (!route) {
		return activeId;
	}
	const exact = tabs.find((tab) => tab.path === route);
	if (exact) {
		return exact.id;
	}
	const path = route.split("?")[0];
	return tabs.find((tab) => tab.path.split("?")[0] === path)?.id ?? activeId;
}
