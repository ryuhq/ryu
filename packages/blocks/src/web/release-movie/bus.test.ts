// The document-level handshake between the header's painted Ryu and the hero's movie.

import { afterAll, afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

const registeredDom = globalThis.document === undefined;
if (registeredDom) {
	GlobalRegistrator.register();
}
afterAll(async () => {
	if (registeredDom) {
		await GlobalRegistrator.unregister();
	}
});

const {
	headerMarkIn,
	movieReady,
	PLAY_EVENT,
	requestMoviePlay,
	setMovieState,
} = await import("./bus.ts");

afterEach(() => {
	setMovieState(null);
	document.body.innerHTML = "";
});

test("the hero marks the document ready, playing, or not at all", () => {
	expect(movieReady()).toBe(false);
	setMovieState("ready");
	expect(document.documentElement.dataset.releaseMovie).toBe("ready");
	expect(movieReady()).toBe(true);
	setMovieState("playing");
	expect(movieReady()).toBe(false);
	setMovieState(null);
	expect(document.documentElement.dataset.releaseMovie).toBeUndefined();
});

test("the header mark's click reaches the hero as a window event", () => {
	let heard = 0;
	const listen = () => {
		heard += 1;
	};
	window.addEventListener(PLAY_EVENT, listen);
	requestMoviePlay();
	window.removeEventListener(PLAY_EVENT, listen);
	expect(heard).toBe(1);
});

test("with no painted mark in the header there is nowhere to fly to", () => {
	const frame = document.createElement("div");
	document.body.append(frame);
	expect(headerMarkIn(frame)).toBeNull();
});
