"use client";

import { Square, Volume2, VolumeX } from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import { BOOM_FRAMES, boomFrameSrc, METEOR_SRC } from "../release-meteor.tsx";
import { PLAY_EVENT, setMovieState } from "./bus.ts";
import { MovieClockContext, useMoviePlaying } from "./clock.ts";
import { cuesBetween, playTick, ticksBetween } from "./cues.ts";
import { PLANET_SOURCES } from "./planet.tsx";
import styles from "./release-movie.module.css";
import { swoosh, wind } from "./sounds.ts";
import { doomAt } from "./timeline.ts";
import { useHeaderWreck } from "./wreck.tsx";

// Play and stop, the sound toggle, and the sound cues. The movie starts when
// the visitor clicks the painted Ryu in the header (bus.ts; a click, so the
// browser allows its sound), holds while the hero is off screen, and `#movie`
// or `#movie=<seconds>` in the URL starts it straight away, for demos.

/** Starting time from the URL hash: `#movie` is 0, `#movie=40` is 40 seconds in. */
export function hashStart(hash: string): number | null {
	const match = /^#movie(?:=(\d+(?:\.\d+)?))?$/.exec(hash);
	return match ? Number(match[1] ?? 0) : null;
}

export function MovieControls() {
	const clock = useContext(MovieClockContext);
	const playing = useMoviePlaying();
	const [muted, setMuted] = useState(false);
	const anchor = useRef<HTMLDivElement>(null);
	useHeaderWreck();

	// Hold while the hero is off screen; start from the URL hash.
	useEffect(() => {
		if (!clock) {
			return;
		}
		const section = anchor.current?.closest("section");
		const observer = new IntersectionObserver(([entry]) =>
			clock.setVisible(entry?.isIntersecting ?? true)
		);
		if (section) {
			observer.observe(section);
		}
		const play = () => clock.play();
		window.addEventListener(PLAY_EVENT, play);
		const start = hashStart(window.location.hash);
		if (
			start !== null &&
			!window.matchMedia("(prefers-reduced-motion: reduce)").matches
		) {
			clock.seek(start);
			clock.play();
		}
		return () => {
			observer.disconnect();
			window.removeEventListener(PLAY_EVENT, play);
		};
	}, [clock]);

	// Fetch and decode every image the movie shows as it starts, so the first
	// explosion frames and planets do not stall a frame while they decode.
	useEffect(() => {
		if (!playing) {
			return;
		}
		const sources = [
			...Array.from({ length: BOOM_FRAMES }, (_, frame) => boomFrameSrc(frame)),
			...PLANET_SOURCES,
			METEOR_SRC,
		];
		for (const source of sources) {
			const image = new Image();
			image.src = source;
			image.decode().catch(() => undefined);
		}
	}, [playing]);

	// Tell the header whether its Ryu starts the movie or is away in it.
	useEffect(() => {
		if (!clock) {
			return;
		}
		setMovieState(playing ? "playing" : "ready");
		return () => setMovieState(null);
	}, [clock, playing]);

	// Play the sound cues the clock passes, the gauge's ticks, and the wind.
	useEffect(() => {
		if (!(clock && playing) || muted) {
			return;
		}
		const stopWind = wind();
		let previous = clock.time();
		const unsubscribe = clock.subscribe(() => {
			const now = clock.time();
			for (const cue of cuesBetween(previous, now)) {
				cue.play();
			}
			if (now > previous) {
				for (const value of ticksBetween(doomAt(previous), doomAt(now))) {
					playTick(value);
				}
			}
			previous = now;
		});
		return () => {
			unsubscribe();
			stopWind();
		};
	}, [clock, playing, muted]);

	if (!clock) {
		return null;
	}
	return (
		<div className={styles.controls} ref={anchor}>
			{playing ? (
				<>
					<button
						aria-label="Stop the movie"
						className={styles.control}
						onClick={() => {
							if (!muted) {
								swoosh(true);
							}
							clock.requestStop();
						}}
						title="Stop"
						type="button"
					>
						<Square
							aria-hidden="true"
							className="size-3.5"
							fill="currentColor"
						/>
					</button>
					<button
						aria-label="Sound"
						aria-pressed={!muted}
						className={styles.control}
						onClick={() => setMuted((value) => !value)}
						title={muted ? "Sound off" : "Sound on"}
						type="button"
					>
						{muted ? (
							<VolumeX aria-hidden="true" className="size-4" />
						) : (
							<Volume2 aria-hidden="true" className="size-4" />
						)}
					</button>
				</>
			) : null}
		</div>
	);
}
