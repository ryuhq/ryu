// The meteor's synthesised sound: white noise of the right length, and silence
// wherever the page may not (or cannot) play sound.

import { expect, test } from "bun:test";
import {
	noise,
	playBoom,
	playWhoosh,
	soundAllowed,
} from "./release-meteor-sound.ts";

function fakeContext(sampleRate: number) {
	let data = new Float32Array(0);
	const source = { buffer: null as unknown };
	const context = {
		sampleRate,
		createBuffer: (_channels: number, length: number) => {
			data = new Float32Array(length);
			return { getChannelData: () => data };
		},
		createBufferSource: () => source,
	};
	return {
		context: context as unknown as AudioContext,
		data: () => data,
		source,
	};
}

test("noise fills a buffer of exactly the asked length with values in -1..1", () => {
	const fake = fakeContext(8000);
	const node = noise(fake.context, 0.25);
	expect(fake.data().length).toBe(2000);
	expect(fake.data().every((value) => value >= -1 && value < 1)).toBe(true);
	expect(fake.data().some((value) => value !== 0)).toBe(true);
	expect(node).toBe(fake.source as unknown as AudioBufferSourceNode);
});

test("without Web Audio, or before the visitor has interacted, it stays silent", () => {
	// The test runtime has no window and no AudioContext: both calls are no-ops.
	expect(() => playWhoosh(1)).not.toThrow();
	expect(() => playBoom()).not.toThrow();
	expect(soundAllowed()).toBe(false);
});
