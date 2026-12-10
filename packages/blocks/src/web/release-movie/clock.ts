"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { LOOP } from "./timeline.ts";

// The movie's clock: seconds into the loop, advanced on animation frames while
// the movie plays and the hero is on screen. Components read it through
// useMovieTime, so only the movie's own pieces re-render as it runs.

export interface MovieClock {
	/** Seconds since the movie started playing, not wrapped by the loop. */
	readonly elapsed: () => number;
	/** Seconds since a stop was asked for, while Ryu heads home; null otherwise. */
	readonly exiting: () => number | null;
	readonly play: () => void;
	readonly playing: () => boolean;
	/** Stops after Ryu has flown home (EXIT seconds). */
	readonly requestStop: () => void;
	/** Moves the clock, for demos and tests. */
	readonly seek: (time: number) => void;
	/** Whether the hero is on screen; the clock holds while it is not. */
	readonly setVisible: (visible: boolean) => void;
	readonly stop: () => void;
	readonly subscribe: (listener: () => void) => () => void;
	/** Seconds into the loop. */
	readonly time: () => number;
}

/** Advances `time` by `delta` seconds around the loop. Long frame gaps count as one short frame. */
export const advance = (time: number, delta: number) =>
	(time + Math.min(delta, 0.1)) % LOOP;

/** How long Ryu takes to fly home when the movie stops. */
export const EXIT = 0.9;

export function createMovieClock(
	now: () => number = () => performance.now()
): MovieClock {
	let time = 0;
	let elapsed = 0;
	let exitStart: number | null = null;
	let playing = false;
	let visible = true;
	let frame = 0;
	let last = 0;
	const listeners = new Set<() => void>();
	const emit = () => {
		for (const listener of listeners) {
			listener();
		}
	};
	const tick = () => {
		const current = now();
		const delta = Math.min((current - last) / 1000, 0.1);
		// The movie plays once: at its end Ryu is home in the header, and it
		// waits for the next click.
		if (time + delta >= LOOP) {
			stop();
			return;
		}
		time = advance(time, delta);
		elapsed += delta;
		last = current;
		if (exitStart !== null && elapsed - exitStart >= EXIT) {
			stop();
			return;
		}
		emit();
		frame = requestAnimationFrame(tick);
	};
	const stop = () => {
		playing = false;
		time = 0;
		elapsed = 0;
		exitStart = null;
		sync();
		emit();
	};
	const sync = () => {
		cancelAnimationFrame(frame);
		if (playing && visible) {
			last = now();
			frame = requestAnimationFrame(tick);
		}
	};
	return {
		time: () => time,
		playing: () => playing,
		elapsed: () => elapsed,
		exiting: () => (exitStart === null ? null : elapsed - exitStart),
		play: () => {
			if (playing) {
				return;
			}
			playing = true;
			elapsed = 0;
			exitStart = null;
			sync();
			emit();
		},
		requestStop: () => {
			if (playing && exitStart === null) {
				exitStart = elapsed;
			}
		},
		stop,
		setVisible: (next) => {
			visible = next;
			sync();
		},
		seek: (next) => {
			time = ((next % LOOP) + LOOP) % LOOP;
			emit();
		},
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
}

export const MovieClockContext = createContext<MovieClock | null>(null);

const idle = () => () => undefined;

/** The movie's time, or null when no movie runs here (the hero without the release theme). */
export function useMovieTime(): number | null {
	const clock = useContext(MovieClockContext);
	return useSyncExternalStore(
		clock?.subscribe ?? idle,
		() => (clock ? clock.time() : null),
		() => (clock ? clock.time() : null)
	);
}

/** Whether the movie is playing. */
export function useMoviePlaying(): boolean {
	const clock = useContext(MovieClockContext);
	return useSyncExternalStore(
		clock?.subscribe ?? idle,
		() => clock?.playing() ?? false,
		() => false
	);
}
