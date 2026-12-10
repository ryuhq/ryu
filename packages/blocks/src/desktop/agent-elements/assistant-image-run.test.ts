import { describe, expect, test } from "bun:test";
import {
	assistantImageRing,
	collectFinishedImageRun,
} from "./assistant-image-run.tsx";
import type { RenderedSdkPart } from "./utils/sdk-tool-observations.ts";

// An agent reply's finished images in a row form one run for the ring; a
// running generation or anything that is not an image ends the run.

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const image = (filename: string) =>
	({
		filename,
		mediaType: "image/png",
		type: "file",
		url: PNG,
	}) as unknown as RenderedSdkPart;
const text = (value: string) =>
	({ text: value, type: "text" }) as unknown as RenderedSdkPart;
const running = {
	data: { prompt: "a fox", status: "generating" },
	type: "data-image-generation",
} as unknown as RenderedSdkPart;

describe("collectFinishedImageRun", () => {
	test("collects images that follow on and stops at prose", () => {
		const parts = [text("hi"), image("a.png"), image("b.png"), text("end")];
		const run = collectFinishedImageRun(parts, 1);
		expect(run.map((item) => item.filename)).toEqual(["a.png", "b.png"]);
	});

	test("a generation still running ends the run", () => {
		const run = collectFinishedImageRun(
			[image("a.png"), running, image("b.png")],
			0
		);
		expect(run).toHaveLength(1);
	});
});

describe("assistantImageRing", () => {
	test("covers every image in the run", () => {
		const ring = assistantImageRing(
			[image("a.png"), image("b.png"), image("c.png"), text("x")],
			0,
			"m1"
		);
		expect(ring?.length).toBe(3);
		expect(ring?.node).toBeTruthy();
	});

	test("is null for a single image", () => {
		expect(assistantImageRing([image("a.png"), text("x")], 0, "m1")).toBeNull();
	});
});
