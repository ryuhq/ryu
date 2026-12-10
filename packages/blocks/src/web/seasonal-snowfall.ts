// How a wind-blown snowflake moves. It is the same model as the react-snowfall
// library that jiaweing.com and amajor.ai use, so the snow falls the same way on
// every site: no side-to-side wobble and no fading. Each flake has its own fall
// speed and wind, both ease toward a new random value every few seconds, and a
// flake that leaves one edge of the screen comes back in at the opposite edge.

type Range = readonly [number, number];

export interface Snowflake {
	/** Seconds until this flake picks its next speed and wind. */
	gustIn: number;
	nextSpeed: number;
	nextWind: number;
	/** Fall speed in px/s. */
	speed: number;
	/** Sideways speed in px/s; positive blows to the right. */
	wind: number;
}

// The library counts in frames at 60 per second; these are its numbers in
// seconds, so the snow looks the same on a 120 Hz or a slow screen.
const FRAMES_PER_SECOND = 60;
/** A flake keeps its target speed and wind for 200 to 300 frames. */
const GUST_SECONDS: Range = [200 / FRAMES_PER_SECOND, 300 / FRAMES_PER_SECOND];
/** Each frame closes 1% of the gap to the target speed and wind. */
const EASE_LEFT_PER_FRAME = 0.99;

const pick = ([min, max]: Range, random: () => number) =>
	min + random() * (max - min);

export function createSnowflake(
	speed: Range,
	wind: Range,
	random: () => number = Math.random
): Snowflake {
	return {
		speed: pick(speed, random),
		wind: pick(wind, random),
		nextSpeed: pick(speed, random),
		nextWind: pick(wind, random),
		gustIn: pick(GUST_SECONDS, random),
	};
}

/** Moves the flake's speed and wind on by `dt` seconds. */
export function stepSnowflake(
	flake: Snowflake,
	speed: Range,
	wind: Range,
	dt: number,
	random: () => number = Math.random
): void {
	const eased = 1 - EASE_LEFT_PER_FRAME ** (dt * FRAMES_PER_SECOND);
	flake.speed += (flake.nextSpeed - flake.speed) * eased;
	flake.wind += (flake.nextWind - flake.wind) * eased;
	flake.gustIn -= dt;
	if (flake.gustIn <= 0) {
		flake.nextSpeed = pick(speed, random);
		flake.nextWind = pick(wind, random);
		flake.gustIn = pick(GUST_SECONDS, random);
	}
}

/**
 * Where a flake of `radius` is after moving along one axis of a screen that is
 * `extent` wide or tall: once it is fully past the edge it was moving toward,
 * it re-enters just outside the opposite edge. A flake that is still on its way
 * in from outside is left alone.
 */
export function wrapAround(
	position: number,
	velocity: number,
	radius: number,
	extent: number
): number {
	if (velocity >= 0 && position > extent + radius) {
		return -radius;
	}
	if (velocity < 0 && position < -radius) {
		return extent + radius;
	}
	return position;
}
