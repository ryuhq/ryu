import { HERO_HEADLINE } from "../hero-copy.ts";
import {
	blip,
	chime,
	dawnChord,
	explosion,
	fall,
	pop,
	rumble,
	siren,
	sparkle,
	swoosh,
	thud,
	tick,
} from "./sounds.ts";
import {
	CATCH_FALL,
	CATCH_FLY,
	CHAOS,
	CHAOS_FALL,
	catchAt,
	chaosImpact,
	FEATURES,
	FOOM_IMPACT,
	FOOM_START,
	LOOP,
	RYU_ENTER,
} from "./timeline.ts";
import {
	REBUILD_PARTS,
	REBUILD_STAGGER,
	REBUILD_START,
} from "./wreck-motion.ts";

// When each sound plays. The times come from timeline.ts and wreck-motion.ts,
// so the sound follows the picture if the movie is retimed.

export interface Cue {
	at: number;
	play: () => void;
}

const HEADLINE_LETTERS = HERO_HEADLINE.length;

export const CUES: readonly Cue[] = [
	// The lost planets: falling, then, a beat after they drop out of sight, a
	// distant explosion, each a little bigger than the last.
	...CHAOS.flatMap(({ at }, order) => [
		{ at, play: () => fall(CHAOS_FALL, 0.6) },
		{
			at: chaosImpact(at),
			play: () => explosion(0.3 + order * 0.08),
		},
	]),
	// The big one: siren and roar as it comes, then the blast and its rumble.
	{
		at: FOOM_START,
		play: () => {
			siren(FOOM_IMPACT - FOOM_START);
			fall(FOOM_IMPACT - FOOM_START, 1.4);
		},
	},
	{
		at: FOOM_IMPACT,
		play: () => {
			explosion(1);
			rumble(4.5);
		},
	},
	// Pieces landing on the floor.
	{ at: FOOM_IMPACT + 0.7, play: () => thud(0.7) },
	{ at: FOOM_IMPACT + 1, play: () => thud(0.5) },
	{ at: FOOM_IMPACT + 1.4, play: () => thud(0.35) },
	// Ryu flies down from the header and puts the page back: a pop for every letter.
	{ at: RYU_ENTER, play: () => swoosh(false) },
	...Array.from({ length: HEADLINE_LETTERS }, (_, index) => ({
		at: REBUILD_START + index * REBUILD_STAGGER + 1,
		play: () => pop(index % 10),
	})),
	{ at: REBUILD_PARTS + 1, play: () => thud(0.7) },
	{ at: REBUILD_PARTS + 1.8, play: () => thud(0.5) },
	// The catches: a fall, a bell on the catch, a sparkle and a card.
	...FEATURES.flatMap((_, index) => [
		{ at: catchAt(index), play: () => fall(CATCH_FALL, 0.35) },
		{ at: catchAt(index) + CATCH_FALL, play: () => chime(index) },
		{
			at: catchAt(index) + CATCH_FALL + CATCH_FLY,
			play: () => {
				sparkle(index);
				blip();
			},
		},
	]),
	// Dawn, once the constellation is complete.
	{ at: 75, play: dawnChord },
	// Ryu flies home to the header.
	{ at: LOOP - 1.4, play: () => swoosh(true) },
];

/** The cues crossed going from `from` to `to` seconds. */
export function cuesBetween(from: number, to: number): Cue[] {
	return CUES.filter(({ at }) => at > from && at <= to);
}

/** Gauge ticks: one each time p(doom) climbs past a multiple of 4. */
export function ticksBetween(fromDoom: number, toDoom: number): number[] {
	const ticks: number[] = [];
	for (
		let value = Math.floor(fromDoom / 4) * 4 + 4;
		value <= toDoom;
		value += 4
	) {
		ticks.push(value);
	}
	return ticks;
}

export const playTick = tick;
