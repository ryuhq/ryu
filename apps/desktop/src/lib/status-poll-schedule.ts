// apps/desktop/src/lib/status-poll-schedule.ts
//
// Timer for the shell's system-status poll (`useSystemStatus`). The poll used a
// bare `setInterval`, so it was the one shell-wide poller that kept running in
// a window hidden to the tray: 12 status requests a minute that nobody could
// see, each waking the webview, the Tauri runtime and Core.
//
// The timer here stops while the page is hidden and starts again when it is
// shown, with one catch-up tick if a tick was due in between. A visible window
// polls exactly as before.
//
// One feature acts on the poll's result while nobody looks: the opt-in
// reconnect retry restarts interrupted runs when the node comes back. It takes
// a hold (`useBackgroundStatusPolling`), and while a hold is taken the timer
// runs in a hidden window too.

import { useEffect } from "react";

/** The part of `document` the timer reads; a test passes its own. */
interface PollPage {
	addEventListener(type: "visibilitychange", listener: () => void): void;
	removeEventListener(type: "visibilitychange", listener: () => void): void;
	readonly visibilityState: DocumentVisibilityState;
}

let holds = 0;
const holdListeners = new Set<() => void>();

function notifyHoldListeners(): void {
	for (const listener of holdListeners) {
		listener();
	}
}

/**
 * Keep the status poll running while the window is hidden, until the returned
 * release function is called. Holds are counted, so two holders do not release
 * each other, and a release function only counts once.
 */
export function holdBackgroundStatusPolling(): () => void {
	holds += 1;
	notifyHoldListeners();
	let released = false;
	return () => {
		if (released) {
			return;
		}
		released = true;
		holds -= 1;
		notifyHoldListeners();
	};
}

/** Take a hold for as long as `active` is true and the caller is mounted. */
export function useBackgroundStatusPolling(active: boolean): void {
	useEffect(() => {
		if (!active) {
			return;
		}
		return holdBackgroundStatusPolling();
	}, [active]);
}

/**
 * Call `tick` every `intervalMs` while the page is visible or a hold is taken.
 * The caller makes its own first call; this only schedules the repeats. When
 * the timer starts again after a pause, `tick` runs at once if a full interval
 * has passed since the last tick, so a shown window never displays a status
 * older than one interval for longer than one request. Returns the stop
 * function.
 */
export function startStatusPolling(
	tick: () => void,
	intervalMs: number,
	page: PollPage = document,
	now: () => number = Date.now
): () => void {
	let timer: ReturnType<typeof setInterval> | null = null;
	let lastTick = now();
	const run = () => {
		lastTick = now();
		tick();
	};
	const sync = () => {
		const wanted = page.visibilityState !== "hidden" || holds > 0;
		if (wanted && timer === null) {
			if (now() - lastTick >= intervalMs) {
				run();
			}
			timer = setInterval(run, intervalMs);
			return;
		}
		if (!wanted && timer !== null) {
			clearInterval(timer);
			timer = null;
		}
	};
	page.addEventListener("visibilitychange", sync);
	holdListeners.add(sync);
	sync();
	return () => {
		page.removeEventListener("visibilitychange", sync);
		holdListeners.delete(sync);
		if (timer !== null) {
			clearInterval(timer);
			timer = null;
		}
	};
}
