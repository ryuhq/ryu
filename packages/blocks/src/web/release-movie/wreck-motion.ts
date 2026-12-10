import { CHAOS, chaosImpact, clamp, FOOM_IMPACT } from "./timeline.ts";

// How the blast wrecks the page and the constellation rebuilds it, as pure
// functions of the movie's time. Thrown pieces fly like real debris: launched
// up and out, pulled down by gravity onto the hero's floor, where they bounce,
// slide and come to rest in a pile. When the rebuild reaches them they fly back
// up into place.

const WRECK_HIT = FOOM_IMPACT + 0.05;
/** When the letters start coming back, one after another. */
export const REBUILD_START = 33.5;
export const REBUILD_STAGGER = 0.14;
const REBUILD_EACH = 1.1;
/** When the buttons and the header come back. */
export const REBUILD_PARTS = 39;
/** Gravity, in px per second squared. */
const GRAVITY = 2200;
/** How much of its speed a piece keeps when it bounces off the floor. */
const BOUNCE = 0.3;
/** With no floor measured yet, pieces stop here. */
const FALLBACK_FLOOR = 1300;

/** A fixed pseudo-random number in [0, 1) for a seed, so a piece always flies the same way. */
export function seeded(seed: number): number {
	const value = Math.sin(seed * 127.1 + 311.7) * 43_758.5453;
	return value - Math.floor(value);
}

export interface Debris {
	/** Spin, in degrees. */
	rotate: number;
	/** Offset from the piece's place, in px. */
	x: number;
	y: number;
}

/** Where a piece may go, as offsets from its place in px: the floor below it and the walls either side. */
export interface Bounds {
	floor: number;
	left: number;
	right: number;
}

const easeInOut = (value: number) =>
	value < 0.5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2;

/** Where a piece is after `seconds` of flight from its launch. */
export function flight(
	seed: number,
	seconds: number,
	power: number,
	bounds?: Bounds
): Debris {
	const vx = (seeded(seed) - 0.5) * 1100 * power;
	const vy = -(420 + seeded(seed + 7) * 520) * power;
	const spin = (seeded(seed + 13) - 0.5) * 900;
	// Pieces settle a little apart in height, so the pile is not a ruled line.
	const floor = (bounds?.floor ?? FALLBACK_FLOOR) - seeded(seed + 21) * 14;
	const wall = (x: number) =>
		bounds ? clamp(x, bounds.left, bounds.right) : x;
	// When it first meets the floor.
	const landing =
		(-vy + Math.sqrt(vy * vy + 2 * GRAVITY * Math.max(0, floor))) / GRAVITY;
	if (seconds <= landing) {
		return {
			x: wall(vx * seconds),
			y: vy * seconds + 0.5 * GRAVITY * seconds ** 2,
			rotate: spin * seconds,
		};
	}
	// One small bounce, then it slides to a stop.
	const since = seconds - landing;
	const up = BOUNCE * (vy + GRAVITY * landing);
	const hop = Math.max(0, up * since - 0.5 * GRAVITY * since ** 2);
	const slide = (vx * 0.35 * (1 - Math.exp(-since * 3))) / 3;
	return {
		x: wall(vx * landing + slide),
		y: floor - hop,
		rotate: spin * landing + (spin * 0.25 * (1 - Math.exp(-since * 3))) / 3,
	};
}

/**
 * Where piece `index` of `count` is: null in place, otherwise its debris
 * offset. `power` scales the launch (whole parts are heavier than letters);
 * `back` is when the rebuild returns it; `bounds` is its floor and walls.
 */
export function wreckPose(
	t: number,
	index: number,
	count: number,
	{
		power = 1,
		back = REBUILD_START + index * REBUILD_STAGGER,
		bounds,
	}: { power?: number; back?: number; bounds?: Bounds } = {}
): Debris | null {
	const launch = WRECK_HIT + clamp(index / Math.max(1, count)) * 0.25;
	if (t < launch) {
		return tremor(t, index);
	}
	// The big blast throws the piece from wherever the small ones left it.
	const knocked = tremor(launch, index) ?? { x: 0, y: 0, rotate: 0 };
	const thrown = flight(
		index,
		Math.max(0, Math.min(t, back) - launch),
		power,
		bounds && {
			floor: bounds.floor - knocked.y,
			left: bounds.left - knocked.x,
			right: bounds.right - knocked.x,
		}
	);
	const landed = {
		x: knocked.x + thrown.x,
		y: knocked.y + thrown.y,
		rotate: knocked.rotate + thrown.rotate,
	};
	if (t < back) {
		return landed;
	}
	const home = easeInOut(clamp((t - back) / REBUILD_EACH));
	if (home >= 1) {
		return null;
	}
	return {
		x: landed.x * (1 - home),
		y: landed.y * (1 - home),
		rotate: (landed.rotate % 360) * (1 - home),
	};
}

/**
 * The small blasts' knocks before the big one: each lost planet's impact makes
 * the piece hop, and leaves it a little more askew than the last, so the page
 * is already shaken when the big one hits. Null while untouched.
 */
export function tremor(t: number, seed: number): Debris | null {
	let x = 0;
	let y = 0;
	let rotate = 0;
	let touched = false;
	CHAOS.forEach(({ at }, order) => {
		const since = t - chaosImpact(at);
		if (since < 0) {
			return;
		}
		touched = true;
		const strength = (order + 1) / CHAOS.length;
		const settle = clamp(since / 0.35);
		x += (seeded(seed + order * 3) - 0.5) * 16 * strength * settle;
		rotate += (seeded(seed + order * 3 + 1) - 0.5) * 10 * strength * settle;
		y +=
			3 * strength * settle -
			22 * strength * Math.exp(-since * 5) * Math.abs(Math.sin(since * 16));
	});
	return touched ? { x, y, rotate } : null;
}

const FIRST_KNOCK = chaosImpact(CHAOS[0].at);

/** Whether pieces may be away from their places at `t`: from the first small blast until the rebuild is done. */
export const wreckActive = (t: number) =>
	t >= FIRST_KNOCK && t < REBUILD_PARTS + 4;

/** A piece's floor and walls inside `frame` (the hero), measured with its own transform cleared. */
export function measureBounds(piece: HTMLElement, frame: Element): Bounds {
	const transform = piece.style.transform;
	piece.style.transform = "";
	const rect = piece.getBoundingClientRect();
	piece.style.transform = transform;
	const box = frame.getBoundingClientRect();
	return {
		floor: box.bottom - rect.bottom,
		left: box.left - rect.left,
		right: box.right - rect.right,
	};
}
