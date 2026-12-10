import { expect, test } from "bun:test";
import { CHAOS, chaosImpact, FOOM_IMPACT } from "./timeline.ts";
import {
	flight,
	REBUILD_PARTS,
	REBUILD_START,
	tremor,
	wreckActive,
	wreckPose,
} from "./wreck-motion.ts";

const bounds = { floor: 500, left: -300, right: 300 };

test("the small blasts knock pieces a little more each time, before the big one", () => {
	expect(tremor(chaosImpact(CHAOS[0].at) - 0.1, 3)).toBeNull();
	const first = tremor(chaosImpact(CHAOS[0].at) + 2, 3);
	const last = tremor(FOOM_IMPACT - 0.1, 3);
	expect(first).not.toBeNull();
	const size = (knock: typeof first) =>
		Math.abs(knock?.x ?? 0) + Math.abs(knock?.rotate ?? 0);
	expect(size(last)).toBeGreaterThan(size(first));
	expect(wreckActive(chaosImpact(CHAOS[0].at) + 0.1)).toBe(true);
	expect(wreckActive(1)).toBe(false);
});

test("thrown pieces fly up, then fall onto the floor and stay inside the walls", () => {
	const early = flight(4, 0.1, 1, bounds);
	expect(early.y).toBeLessThan(0);
	const landed = flight(4, 5, 1, bounds);
	expect(landed.y).toBeGreaterThan(bounds.floor - 20);
	expect(landed.y).toBeLessThanOrEqual(bounds.floor);
	expect(landed.x).toBeGreaterThanOrEqual(bounds.left);
	expect(landed.x).toBeLessThanOrEqual(bounds.right);
});

test("the rebuild brings every piece home", () => {
	const piled = wreckPose(REBUILD_START - 0.5, 0, 30, { bounds });
	expect(piled?.y).toBeGreaterThan(bounds.floor - 60);
	expect(wreckPose(REBUILD_START + 5, 0, 30, { bounds })).toBeNull();
	expect(
		wreckPose(REBUILD_PARTS + 3, 100, 2, { back: REBUILD_PARTS, bounds })
	).toBeNull();
});
