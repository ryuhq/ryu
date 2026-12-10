"use client";

import { type ReactNode, useEffect, useState } from "react";
import {
	createMovieClock,
	type MovieClock,
	MovieClockContext,
} from "./clock.ts";

/**
 * Runs the release hero's movie for its children: one clock that the sky's
 * pieces, the actors, the wrecked headline and the controls all read. Off (no
 * clock) without the release theme or for visitors who ask for reduced motion.
 */
export function ReleaseMovieProvider({
	children,
	enabled,
}: {
	children: ReactNode;
	enabled: boolean;
}) {
	const [clock, setClock] = useState<MovieClock | null>(null);
	useEffect(() => {
		if (
			!enabled ||
			window.matchMedia("(prefers-reduced-motion: reduce)").matches
		) {
			setClock(null);
			return;
		}
		const next = createMovieClock();
		setClock(next);
		return () => next.stop();
	}, [enabled]);
	return (
		<MovieClockContext.Provider value={clock}>
			{children}
		</MovieClockContext.Provider>
	);
}
