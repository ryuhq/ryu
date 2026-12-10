"use client";

import { type CSSProperties, useEffect, useState } from "react";
import { playBoom, playWhoosh } from "./release-meteor-sound.ts";
import styles from "./release-theme.module.css";

// The release hero's rare event: now and then a big meteor falls past the
// clouds, disappears behind them toward the ground beyond the horizon, and a
// moment later the film's explosion (tools/ryu-pdoom-gauge-film `?layer=boom`)
// billows up from behind the cloud sea and lights it. Most visits never see it;
// `#meteor` in the URL forces it, for demos. The pieces render between the
// sky's layers (release-theme.tsx): the fall and the explosion behind the
// clouds, the light over them.

const BOOM_ASSETS = "/content/release/pdoom/boom";
export const METEOR_SRC = "/content/release/pdoom/meteor.webp?v=3";

/** The film's cel meteor, its head on the parent's origin, turned `angle` degrees (0 heads right). */
export function MeteorSprite({
	angle,
	width,
}: {
	angle: number;
	width: string;
}) {
	return (
		<span
			className={styles.meteorSprite}
			style={
				{
					"--meteor-angle": `${angle}deg`,
					"--meteor-w": width,
					backgroundImage: `url(${METEOR_SRC})`,
				} as CSSProperties
			}
		/>
	);
}

/** How often a visit gets the meteor. */
export const STRIKE_CHANCE = 0.12;
const FORCE_HASH = "#meteor";

/** The explosion's frames: the film's boom on twos, 12 a second. */
export const BOOM_FRAMES = 21;
const FRAME_MS = 1000 / 12;

// The fall, then the beat while it drops out of sight toward the ground.
const FALL_MS = 1500;
const HIDDEN_MS = 650;
// The light on the clouds outlasts the explosion.
const AFTERGLOW_MS = 2600;

/** When the meteor falls for this visit, in ms after load, or null for never. */
export function strikeDelay(random: () => number, hash: string): number | null {
	if (hash === FORCE_HASH) {
		return 1500;
	}
	if (random() >= STRIKE_CHANCE) {
		return null;
	}
	return 8000 + random() * 17_000;
}

export const boomFrameSrc = (frame: number) =>
	`${BOOM_ASSETS}/boom-${String(frame).padStart(2, "0")}.webp`;

export interface MeteorStrike {
	/** The meteor is falling, before it drops behind the clouds. */
	falling: boolean;
	/** The explosion frame showing, or null. */
	frame: number | null;
	/** The impact's light is on the clouds. */
	lit: boolean;
}

const QUIET: MeteorStrike = { falling: false, frame: null, lit: false };

/** Runs this visit's meteor, if it gets one. */
export function useMeteorStrike(): MeteorStrike {
	const [strike, setStrike] = useState<MeteorStrike>(QUIET);

	useEffect(() => {
		if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
			return;
		}
		const delay = strikeDelay(Math.random, window.location.hash);
		if (delay === null) {
			return;
		}
		const timers: ReturnType<typeof setTimeout>[] = [];
		const at = (ms: number, run: () => void) =>
			timers.push(setTimeout(run, ms));
		at(delay, () => {
			// Fetch the explosion while the meteor falls.
			for (let frame = 0; frame < BOOM_FRAMES; frame++) {
				new Image().src = boomFrameSrc(frame);
			}
			setStrike({ falling: true, frame: null, lit: false });
			playWhoosh(FALL_MS / 1000);
		});
		at(delay + FALL_MS, () => setStrike(QUIET));
		const boomAt = delay + FALL_MS + HIDDEN_MS;
		at(boomAt, playBoom);
		for (let frame = 0; frame < BOOM_FRAMES; frame++) {
			at(boomAt + frame * FRAME_MS, () =>
				setStrike({ falling: false, frame, lit: true })
			);
		}
		const boomEnd = boomAt + BOOM_FRAMES * FRAME_MS;
		at(boomEnd, () => setStrike({ falling: false, frame: null, lit: true }));
		at(boomEnd + AFTERGLOW_MS, () => setStrike(QUIET));
		return () => {
			for (const timer of timers) {
				clearTimeout(timer);
			}
		};
	}, []);

	return strike;
}

/** The meteor falling toward the horizon, drawn behind the clouds. */
export function MeteorFall({ strike }: { strike: MeteorStrike }) {
	if (!strike.falling) {
		return null;
	}
	return (
		<span className={styles.strike} data-release-meteor-strike="fall">
			<span className={styles.bolide}>
				<MeteorSprite angle={139} width="18rem" />
			</span>
		</span>
	);
}

/** The explosion rising from beyond the horizon, between the cloud rows. */
export function MeteorBoom({ strike }: { strike: MeteorStrike }) {
	if (strike.frame === null) {
		return null;
	}
	return (
		<img
			alt=""
			className={styles.boom}
			data-release-meteor-strike="boom"
			src={boomFrameSrc(strike.frame)}
		/>
	);
}

/** The impact's light washing over the clouds. */
export function MeteorLight({ strike }: { strike: MeteorStrike }) {
	return strike.lit ? <span className={styles.impactLight} /> : null;
}
