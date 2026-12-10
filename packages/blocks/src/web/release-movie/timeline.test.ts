import { expect, test } from "bun:test";
import {
	activeCard,
	CATCH_START,
	CHAOS,
	CHAOS_DELAY,
	CHAOS_FALL,
	catchStars,
	chaosBooms,
	chaosImpact,
	chaosStars,
	cloudShove,
	constellationFade,
	constellationLines,
	doomAt,
	FOOM_IMPACT,
	FOOM_START,
	foomBoomFrame,
	LOOP,
	NODES,
	RYU_ENTER,
	RYU_HOME,
	RYU_RETURN,
	ryuPose,
	sceneAt,
} from "./timeline.ts";

test("the movie runs calm, chaos, foom, rebuild, catch, dawn, in that order", () => {
	const order = [
		1,
		CHAOS[0].at + 1,
		FOOM_IMPACT + 1,
		RYU_RETURN + 1,
		CATCH_START + 1,
		LOOP - 1,
	].map(sceneAt);
	expect(order).toEqual(["calm", "chaos", "foom", "rebuild", "catch", "dawn"]);
	expect(FOOM_START).toBeLessThan(CATCH_START);
});

test("a lost planet drops out of sight, and only a beat later explodes beyond the horizon", () => {
	const { at } = CHAOS[0];
	expect(chaosStars(at + CHAOS_FALL / 2)).toHaveLength(1);
	// Gone behind the clouds, not yet exploded.
	const hidden = at + CHAOS_FALL + CHAOS_DELAY / 2;
	expect(chaosStars(hidden)).toHaveLength(0);
	expect(chaosBooms(hidden, 21)).toHaveLength(0);
	expect(chaosImpact(at)).toBe(at + CHAOS_FALL + CHAOS_DELAY);
	expect(chaosBooms(chaosImpact(at) + 0.01, 21)).toEqual([
		{ key: "boom-0", x: CHAOS[0].x, frame: 0 },
	]);
});

test("p(doom) climbs through the chaos, pins after the big one, and ends low", () => {
	expect(doomAt(1)).toBeLessThan(5);
	expect(doomAt(FOOM_START)).toBeGreaterThan(doomAt(CHAOS[0].at));
	expect(doomAt(FOOM_IMPACT + 2)).toBe(100);
	expect(doomAt(LOOP - 1)).toBeLessThan(5);
});

test("the big one plays the film's explosion once, frame by frame, and spreads the clouds", () => {
	expect(foomBoomFrame(FOOM_IMPACT - 0.1, 21)).toBeNull();
	expect(foomBoomFrame(FOOM_IMPACT + 0.5, 21)).toBe(6);
	expect(foomBoomFrame(FOOM_IMPACT + 5, 21)).toBeNull();
	expect(cloudShove(FOOM_IMPACT - 1).stretch).toBe(0);
	expect(cloudShove(FOOM_IMPACT + 0.2).stretch).toBeGreaterThan(0.05);
	expect(cloudShove(FOOM_IMPACT + 20)).toMatchObject({ stretch: 0, y: 0 });
});

test("Ryu catches five planets into a constellation, one card at a time, gone by the end", () => {
	expect(catchStars(CATCH_START - 1)).toEqual([]);
	const done = catchStars(LOOP - 10);
	expect(done).toHaveLength(NODES.length);
	expect(done.every((star) => star.placed)).toBe(true);
	expect(constellationLines(LOOP - 10).every((line) => line === 1)).toBe(true);
	expect(constellationFade(LOOP - 0.5)).toBe(0);
	const card = activeCard(CATCH_START + 3);
	expect(card?.feature.title).toBe("Gateway");
	expect(activeCard(CATCH_START - 1)).toBeNull();
});

test("Ryu comes down after the big one, works the floor and the header, then goes home", () => {
	expect(RYU_ENTER).toBeGreaterThan(FOOM_IMPACT);
	expect(ryuPose(1)).toMatchObject({ x: RYU_HOME.x, y: RYU_HOME.y });
	// Down at the pile while the letters go back, then up at the header.
	expect(ryuPose(35).y).toBeGreaterThan(80);
	expect(ryuPose(40.5).y).toBeLessThan(15);
	expect(ryuPose(36).x).toBeGreaterThan(ryuPose(34).x);
	expect(ryuPose(CATCH_START - 0.1)).toMatchObject({
		x: RYU_HOME.x,
		y: RYU_HOME.y,
	});
});
