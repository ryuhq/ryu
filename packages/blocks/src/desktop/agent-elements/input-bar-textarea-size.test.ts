import { expect, test } from "bun:test";
import {
	COMPACT_ROW_MIN_INPUT_WIDTH,
	compactRowTooNarrow,
} from "./input-bar-textarea-size.ts";

test("a draft squeezed below the floor moves the composer to two rows", () => {
	expect(compactRowTooNarrow(150, 744)).toBe(true);
	// Squeezed to nothing by its neighbours: the worst case, not a skipped one.
	expect(compactRowTooNarrow(0, 540)).toBe(true);
});

test("a draft with room keeps the one-row layout", () => {
	expect(compactRowTooNarrow(COMPACT_ROW_MIN_INPUT_WIDTH, 744)).toBe(false);
	expect(compactRowTooNarrow(420, 744)).toBe(false);
});

test("a composer that is not on screen gives no verdict", () => {
	// A retained tab is parked under display:none and measures 0 everywhere.
	expect(compactRowTooNarrow(0, 0)).toBe(false);
});
