import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	BOOM_FRAMES,
	boomFrameSrc,
	MeteorBoom,
	MeteorFall,
	MeteorLight,
	STRIKE_CHANCE,
	strikeDelay,
} from "./release-meteor.tsx";

const fixed = (...values: number[]) => {
	let index = 0;
	return () => values[index++ % values.length] ?? 0;
};

test("most visits never see the meteor; the rest see it 8 to 25 seconds in", () => {
	expect(strikeDelay(fixed(STRIKE_CHANCE), "")).toBeNull();
	expect(strikeDelay(fixed(0.99), "")).toBeNull();
	expect(strikeDelay(fixed(0, 0), "")).toBe(8000);
	expect(strikeDelay(fixed(0.05, 1), "")).toBe(25_000);
});

test("#meteor forces the strike soon after load", () => {
	expect(strikeDelay(fixed(0.99), "#meteor")).toBe(1500);
});

test("the explosion plays the film's frames in order", () => {
	expect(BOOM_FRAMES).toBe(21);
	expect(boomFrameSrc(0)).toBe("/content/release/pdoom/boom/boom-00.webp");
	expect(boomFrameSrc(20)).toBe("/content/release/pdoom/boom/boom-20.webp");
	const quiet = { falling: false, frame: null, lit: false };
	expect(renderToStaticMarkup(<MeteorBoom strike={quiet} />)).toBe("");
	expect(renderToStaticMarkup(<MeteorFall strike={quiet} />)).toBe("");
	expect(renderToStaticMarkup(<MeteorLight strike={quiet} />)).toBe("");
	const exploding = { falling: false, frame: 7, lit: true };
	expect(renderToStaticMarkup(<MeteorBoom strike={exploding} />)).toContain(
		"boom-07.webp"
	);
	expect(renderToStaticMarkup(<MeteorLight strike={exploding} />)).not.toBe("");
	const falling = { falling: true, frame: null, lit: false };
	expect(renderToStaticMarkup(<MeteorFall strike={falling} />)).toContain(
		'data-release-meteor-strike="fall"'
	);
});
