import { describe, expect, test } from "bun:test";
import {
	BACK_SCALE,
	BOX_H,
	ORBIT,
	PAD,
	ringRise,
	spotOf,
	turnFor,
	wrap,
} from "./image-carousel-ring.ts";

// Placement maths for the image carousel ring: the front card is full size and
// centred, the card opposite is smallest and highest, and turning to a card
// always takes the short way round.

describe("spotOf", () => {
	test("the front card is centred, full size and on top", () => {
		const front = spotOf(0, 0, 4, 1, 50);
		expect(front.x).toBeCloseTo(0);
		expect(front.y).toBeCloseTo(0);
		expect(front.s).toBeCloseTo(1);
		expect(front.z).toBe(100);
	});

	test("the card opposite the front is smallest, raised and underneath", () => {
		const back = spotOf(2, 0, 4, 1, 50);
		expect(back.x).toBeCloseTo(0);
		expect(back.y).toBeCloseTo(-50);
		expect(back.s).toBeCloseTo(BACK_SCALE);
		expect(back.z).toBe(0);
	});

	test("a side card sits out at the orbit, and fit scales everything", () => {
		const side = spotOf(1, 0, 4, 0.5, 50);
		expect(side.x).toBeCloseTo(ORBIT * 0.5);
		expect(side.s).toBeCloseTo(((BACK_SCALE + 1) / 2) * 0.5);
	});

	test("half a turn puts the next card halfway to the front", () => {
		const a = spotOf(0, 0.5, 2, 1, 0);
		const b = spotOf(1, 0.5, 2, 1, 0);
		expect(a.s).toBeCloseTo(b.s);
		expect(a.x).toBeCloseTo(-b.x);
	});
});

describe("turnFor", () => {
	test("takes the short way round across the seam", () => {
		expect(turnFor(5, 0, 6)).toBe(-1);
		expect(turnFor(1, 0, 6)).toBe(1);
		expect(turnFor(0, 11.6, 6)).toBe(12);
	});

	test("never wraps the turn back to the first lap", () => {
		expect(turnFor(2, 7, 6)).toBe(8);
		expect(wrap(turnFor(2, 7, 6), 6)).toBe(2);
	});
});

describe("ringRise", () => {
	test("the stage fits the front card below and the back card above", () => {
		const rise = ringRise(BOX_H);
		expect(rise.down).toBe(BOX_H / 2);
		expect(rise.up).toBeCloseTo(rise.lean + (BOX_H * BACK_SCALE) / 2);
		expect(rise.stageH).toBeCloseTo(rise.up + rise.down + PAD * 2);
	});

	test("wide pictures make a shorter stage than tall ones", () => {
		expect(ringRise(100).stageH).toBeLessThan(ringRise(BOX_H).stageH);
	});
});

test("wrap keeps any index inside the ring", () => {
	expect(wrap(-1, 4)).toBe(3);
	expect(wrap(9, 4)).toBe(1);
});
