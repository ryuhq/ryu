/**
 * Geometry and motion for the image carousel ring: where each card sits on
 * the turntable for a given turn, how tall the stage must be, and the small
 * spring that drives a card's press tilt. Kept apart from the component so
 * the placement maths can be tested on its own.
 */

import { useEffect, useRef, useState } from "react";

/* ── the box every card fits inside, at full size ─────────────
   Each card keeps its picture's own ratio inside this box, so a
   screenshot is wide and a phone photo is tall, like prints put
   down on a table rather than slats cut to one shape. */
export const BOX_W = 208;
export const BOX_H = 184;
/* how far out to each side the ring reaches */
export const ORBIT = 112;
/* how much higher a card at the back sits than one at the front, as a
   share of the tallest card. Big enough that a card directly behind (two
   or four images) still shows its top edge over the front card. */
const LEAN_RATIO = 0.315;
/* the back of the ring is drawn at this size */
export const BACK_SCALE = 0.6;
export const PAD = 14;
/* the widest the ring paints, measured from its centre */
const REACH_X = ORBIT + BOX_W * 0.44;
export const STAGE_W = Math.round(REACH_X * 2 + PAD * 2);
/* on narrow columns the whole ring is drawn smaller, never cut */
export const MIN_FIT = 0.5;
/* room kept clear at the scroll area's right edge for a `fill` ring */
export const FILL_GUTTER = 16;

/* px of drag that turn the ring one position, at full size */
export const PULL = 140;
/* ms of travel a flick is projected forward on release */
export const TOSS = 150;
/* a flick may carry at most this many cards */
export const MOST = 2;
/* ms for the ring to settle on a card */
export const SETTLE_MS = 620;
/* movement under this many px is a tap, not a drag */
export const TAP_SLOP = 4;
/* how deep the pointer presses a card, in degrees of tilt */
export const PRESS_TILT = 6.5;

/* resting angles that are merely different: no pattern to spot */
export const ANGLE = [-4.2, 2.6, -1.4, 3.8, 1.7, -2.9, 0.8, -3.4];
/* drift periods that never line up, so the ring never breathes in unison */
export const PERIOD = [4.7, 5.9, 6.7, 5.3, 7.1, 6.1, 4.9, 5.6];

export const clamp = (v: number, lo: number, hi: number) =>
	Math.min(hi, Math.max(lo, v));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeOut = (t: number) => 1 - (1 - t) ** 4;
export const wrap = (i: number, n: number) => ((i % n) + n) % n;

export function prefersStillness(): boolean {
	return (
		typeof window !== "undefined" &&
		Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
	);
}

/* The ring's height follows its tallest picture, so a set of wide
   screenshots does not sit on a band of empty space kept for portraits. */
export function ringRise(tallest: number) {
	const lean = tallest * LEAN_RATIO;
	/* top of the highest back card, and bottom of the front card */
	const up = lean + (tallest * BACK_SCALE) / 2;
	const down = tallest / 2;
	return { down, lean, stageH: up + down + PAD * 2, up };
}

export interface Spot {
	s: number;
	x: number;
	y: number;
	z: number;
}

/* One function places a card, read by the first paint and by the drag. */
export function spotOf(
	i: number,
	turn: number,
	n: number,
	fit: number,
	lean: number
): Spot {
	const th = (i - turn) * ((Math.PI * 2) / n);
	const f = (Math.cos(th) + 1) / 2;
	return {
		s: mix(BACK_SCALE, 1, f) * fit,
		x: Math.sin(th) * ORBIT * fit,
		y: -(1 - f) * lean * fit,
		z: Math.round(f * 100),
	};
}

export function writeSpot(el: HTMLElement, sp: Spot, angle: number) {
	el.style.transform = `translate(-50%, -50%) translate(${sp.x.toFixed(2)}px, ${sp.y.toFixed(2)}px) rotate(${angle}deg) scale(${sp.s.toFixed(4)})`;
	el.style.zIndex = String(sp.z);
}

/* the nearest whole turn that puts card `i` at the front */
export function turnFor(i: number, from: number, n: number): number {
	const base = Math.round(from);
	const delta = wrap(i - base, n);
	return delta > n / 2 ? base + delta - n : base + delta;
}

export function useSpring(target: number, instant: boolean): number {
	const [at, setAt] = useState(target);
	const cur = useRef(target);
	const vel = useRef(0);

	useEffect(() => {
		if (instant) {
			cur.current = target;
			vel.current = 0;
			setAt(target);
			return;
		}
		const k = 0.16;
		const d = 0.72;
		let prev = 0;
		let id = 0;
		const tick = (t: number) => {
			const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1;
			prev = t;
			vel.current += (target - cur.current) * k * dt;
			vel.current *= d ** dt;
			cur.current += vel.current * dt;
			if (
				Math.abs(target - cur.current) < 0.002 &&
				Math.abs(vel.current) < 0.002
			) {
				cur.current = target;
				vel.current = 0;
				setAt(target);
				return;
			}
			setAt(cur.current);
			id = requestAnimationFrame(tick);
		};
		id = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(id);
	}, [target, instant]);

	return at;
}
