import { expect, test } from "bun:test";
import { CUES, cuesBetween, ticksBetween } from "./cues.ts";
import { pentatonic } from "./sounds.ts";
import { CHAOS, chaosImpact, FOOM_IMPACT, LOOP } from "./timeline.ts";

test("every beat has a sound, all inside the movie", () => {
	expect(CUES.every(({ at }) => at >= 0 && at < LOOP)).toBe(true);
	const times = CUES.map(({ at }) => at);
	// The lost planets explode on the ground, a beat after they fall, and the big one lands.
	for (const { at } of CHAOS) {
		expect(times).toContain(chaosImpact(at));
	}
	expect(times).toContain(FOOM_IMPACT);
});

test("the clock plays the cues it passes, once", () => {
	const crossed = cuesBetween(FOOM_IMPACT - 0.01, FOOM_IMPACT + 0.01);
	expect(crossed.map(({ at }) => at)).toContain(FOOM_IMPACT);
	expect(cuesBetween(FOOM_IMPACT + 0.01, FOOM_IMPACT + 0.01)).toEqual([]);
});

test("the gauge ticks each time p(doom) climbs past a step of 4", () => {
	expect(ticksBetween(3, 13)).toEqual([4, 8, 12]);
	expect(ticksBetween(13, 13.5)).toEqual([]);
});

test("the chimes follow a pentatonic scale", () => {
	expect(pentatonic(0)).toBeCloseTo(523.25);
	expect(pentatonic(5)).toBeCloseTo(1046.5);
	expect(pentatonic(1)).toBeGreaterThan(pentatonic(0));
});
