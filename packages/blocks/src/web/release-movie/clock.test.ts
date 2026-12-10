import { afterEach, beforeEach, expect, test } from "bun:test";
import { advance, createMovieClock, EXIT } from "./clock.ts";
import { LOOP } from "./timeline.ts";

// The clock advances on animation frames; these tests drive the frames by hand.
let frames: FrameRequestCallback[] = [];
const original = {
	raf: globalThis.requestAnimationFrame,
	caf: globalThis.cancelAnimationFrame,
};

beforeEach(() => {
	frames = [];
	globalThis.requestAnimationFrame = (callback) => {
		frames.push(callback);
		return frames.length;
	};
	globalThis.cancelAnimationFrame = () => {
		frames = [];
	};
});

afterEach(() => {
	globalThis.requestAnimationFrame = original.raf;
	globalThis.cancelAnimationFrame = original.caf;
});

function step(now: { value: number }, seconds: number) {
	now.value += seconds * 1000;
	const pending = frames;
	frames = [];
	for (const frame of pending) {
		frame(now.value);
	}
}

test("a long gap between frames counts as one short frame", () => {
	expect(advance(10, 0.016)).toBeCloseTo(10.016);
	expect(advance(10, 5)).toBeCloseTo(10.1);
});

test("the movie plays once and stops at its end, waiting for the next click", () => {
	const now = { value: 0 };
	const clock = createMovieClock(() => now.value);
	clock.play();
	expect(clock.playing()).toBe(true);
	step(now, 0.05);
	expect(clock.time()).toBeCloseTo(0.05);
	clock.seek(LOOP - 0.04);
	step(now, 0.05);
	expect(clock.playing()).toBe(false);
	expect(clock.time()).toBe(0);
});

test("stopping lets Ryu fly home first", () => {
	const now = { value: 0 };
	const clock = createMovieClock(() => now.value);
	clock.play();
	step(now, 0.05);
	clock.requestStop();
	expect(clock.playing()).toBe(true);
	for (let elapsed = 0; elapsed <= EXIT + 0.1; elapsed += 0.05) {
		step(now, 0.05);
	}
	expect(clock.playing()).toBe(false);
});
