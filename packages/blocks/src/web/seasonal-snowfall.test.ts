import { expect, test } from "bun:test";
import {
	createSnowflake,
	stepSnowflake,
	wrapAround,
} from "./seasonal-snowfall.ts";

const SPEED = [60, 180] as const;
const WIND = [-30, 120] as const;

test("a new flake starts inside the speed and wind ranges", () => {
	for (let i = 0; i < 50; i++) {
		const flake = createSnowflake(SPEED, WIND);
		expect(flake.speed).toBeGreaterThanOrEqual(SPEED[0]);
		expect(flake.speed).toBeLessThanOrEqual(SPEED[1]);
		expect(flake.wind).toBeGreaterThanOrEqual(WIND[0]);
		expect(flake.wind).toBeLessThanOrEqual(WIND[1]);
		expect(flake.gustIn).toBeGreaterThan(0);
	}
});

test("speed and wind ease toward their targets without overshooting", () => {
	const flake = {
		speed: 60,
		wind: -30,
		nextSpeed: 180,
		nextWind: 120,
		gustIn: 100,
	};
	stepSnowflake(flake, SPEED, WIND, 1 / 60);
	// One 60 fps frame closes 1% of the gap, as the library does.
	expect(flake.speed).toBeCloseTo(61.2, 5);
	expect(flake.wind).toBeCloseTo(-28.5, 5);

	for (let i = 0; i < 60 * 30; i++) {
		stepSnowflake(flake, SPEED, WIND, 1 / 60);
	}
	expect(flake.speed).toBeCloseTo(180, 3);
	expect(flake.wind).toBeCloseTo(120, 3);
});

test("easing does not depend on the frame rate", () => {
	const make = () => ({
		speed: 60,
		wind: 0,
		nextSpeed: 180,
		nextWind: 0,
		gustIn: 100,
	});
	const smooth = make();
	const choppy = make();
	for (let i = 0; i < 120; i++) {
		stepSnowflake(smooth, SPEED, WIND, 1 / 120);
	}
	for (let i = 0; i < 20; i++) {
		stepSnowflake(choppy, SPEED, WIND, 1 / 20);
	}
	expect(smooth.speed).toBeCloseTo(choppy.speed, 6);
});

test("a flake picks a new speed and wind when its gust runs out", () => {
	const flake = {
		speed: 100,
		wind: 10,
		nextSpeed: 100,
		nextWind: 10,
		gustIn: 0.01,
	};
	// A fixed roll of 1 picks the top of each range.
	stepSnowflake(flake, SPEED, WIND, 1 / 60, () => 1);
	expect(flake.nextSpeed).toBe(180);
	expect(flake.nextWind).toBe(120);
	expect(flake.gustIn).toBeCloseTo(5, 9);
});

test("a flake that leaves one edge comes back at the opposite edge", () => {
	// Falling off the bottom, or blown off the right: back in at the start.
	expect(wrapAround(804, 100, 3, 800)).toBe(-3);
	// Blown off the left: back in on the right.
	expect(wrapAround(-4, -20, 3, 800)).toBe(803);
	// Still on screen, or only partly past the edge: left alone.
	expect(wrapAround(400, 100, 3, 800)).toBe(400);
	expect(wrapAround(802, 100, 3, 800)).toBe(802);
});

test("a flake still falling in from above the screen is not wrapped", () => {
	expect(wrapAround(-500, 100, 3, 800)).toBe(-500);
});
