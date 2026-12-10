import { describe, expect, test } from "bun:test";
import { formatSpokenTime, formatTime } from "./format-time.ts";

describe("formatTime", () => {
	test("under an hour reads as minutes and seconds", () => {
		expect(formatTime(0)).toBe("0:00");
		expect(formatTime(21.9)).toBe("0:21");
		expect(formatTime(596)).toBe("9:56");
	});

	test("the reference length decides the shape, so both sides match", () => {
		expect(formatTime(42, 3733)).toBe("0:00:42");
		expect(formatTime(3733, 3733)).toBe("1:02:13");
	});

	test("a length that is not a real number reads as zero", () => {
		expect(formatTime(Number.NaN)).toBe("0:00");
		expect(formatTime(-5)).toBe("0:00");
		expect(formatTime(Number.POSITIVE_INFINITY)).toBe("0:00");
	});
});

describe("formatSpokenTime", () => {
	test("a zero length falls back to the clock form", () => {
		expect(formatSpokenTime(0)).toBe("0:00");
	});

	test("a real length is spoken with its units, or as the clock form", () => {
		const spoken = formatSpokenTime(65);
		expect(spoken === "1:05" || /1\D+5/.test(spoken)).toBe(true);
	});
});
