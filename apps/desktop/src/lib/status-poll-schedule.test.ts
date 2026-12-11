import { afterEach, expect, test } from "bun:test";
import {
	holdBackgroundStatusPolling,
	startStatusPolling,
} from "./status-poll-schedule.ts";

const INTERVAL_MS = 20;

interface PageState {
	visibilityState: DocumentVisibilityState;
}

function fakePage(visibilityState: DocumentVisibilityState) {
	const state: PageState = { visibilityState };
	return Object.assign(new EventTarget(), state);
}

function show(page: ReturnType<typeof fakePage>, visible: boolean): void {
	page.visibilityState = visible ? "visible" : "hidden";
	page.dispatchEvent(new Event("visibilitychange"));
}

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) {
		cleanup();
	}
});

test("a visible page ticks on the interval and stops when asked", async () => {
	let ticks = 0;
	const stop = startStatusPolling(
		() => {
			ticks += 1;
		},
		INTERVAL_MS,
		fakePage("visible")
	);
	cleanups.push(stop);
	// The caller makes the first call itself; starting schedules repeats only.
	expect(ticks).toBe(0);
	await wait(INTERVAL_MS * 6);
	expect(ticks).toBeGreaterThanOrEqual(2);
	stop();
	const stopped = ticks;
	await wait(INTERVAL_MS * 4);
	expect(ticks).toBe(stopped);
});

test("a hidden page does not tick, and a page hidden later stops ticking", async () => {
	let ticks = 0;
	const page = fakePage("hidden");
	cleanups.push(
		startStatusPolling(
			() => {
				ticks += 1;
			},
			INTERVAL_MS,
			page
		)
	);
	await wait(INTERVAL_MS * 5);
	expect(ticks).toBe(0);

	show(page, true);
	await wait(INTERVAL_MS * 5);
	expect(ticks).toBeGreaterThanOrEqual(1);

	show(page, false);
	const hiddenAt = ticks;
	await wait(INTERVAL_MS * 5);
	expect(ticks).toBe(hiddenAt);
});

test("showing the page ticks at once only when a tick was due", () => {
	let ticks = 0;
	let clock = 1000;
	const page = fakePage("visible");
	cleanups.push(
		startStatusPolling(
			() => {
				ticks += 1;
			},
			60_000,
			page,
			() => clock
		)
	);

	// Hidden for less than one interval: the next tick comes from the timer.
	show(page, false);
	clock += 59_999;
	show(page, true);
	expect(ticks).toBe(0);

	// Hidden across a due tick: one catch-up tick, not one per missed interval.
	show(page, false);
	clock += 600_000;
	show(page, true);
	expect(ticks).toBe(1);

	// The catch-up tick restarts the count, and a second "visible" event while
	// the timer runs changes nothing.
	show(page, true);
	show(page, false);
	clock += 1;
	show(page, true);
	expect(ticks).toBe(1);
});

test("a hold keeps a hidden page ticking until the last hold is released", async () => {
	let ticks = 0;
	const page = fakePage("hidden");
	cleanups.push(
		startStatusPolling(
			() => {
				ticks += 1;
			},
			INTERVAL_MS,
			page
		)
	);
	const releaseFirst = holdBackgroundStatusPolling();
	const releaseSecond = holdBackgroundStatusPolling();
	cleanups.push(releaseFirst, releaseSecond);
	await wait(INTERVAL_MS * 5);
	expect(ticks).toBeGreaterThanOrEqual(1);

	// Releasing one hold twice must not release the other holder.
	releaseFirst();
	releaseFirst();
	const afterFirst = ticks;
	await wait(INTERVAL_MS * 5);
	expect(ticks).toBeGreaterThan(afterFirst);

	releaseSecond();
	const afterSecond = ticks;
	await wait(INTERVAL_MS * 5);
	expect(ticks).toBe(afterSecond);
});

test("stopping removes the listeners, so later events start no timer", async () => {
	let ticks = 0;
	const page = fakePage("hidden");
	const stop = startStatusPolling(
		() => {
			ticks += 1;
		},
		INTERVAL_MS,
		page
	);
	stop();
	show(page, true);
	const release = holdBackgroundStatusPolling();
	cleanups.push(release);
	await wait(INTERVAL_MS * 5);
	expect(ticks).toBe(0);
});
