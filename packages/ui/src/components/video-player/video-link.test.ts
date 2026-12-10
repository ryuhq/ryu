import { describe, expect, test } from "bun:test";
import { isVideoAttachment, parseVideoLink } from "./video-link.ts";

describe("parseVideoLink", () => {
	test("YouTube watch, short, shorts and embed links", () => {
		const watch = parseVideoLink(
			"https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s"
		);
		expect(watch).toMatchObject({
			id: "dQw4w9WgXcQ",
			kind: "provider",
			provider: "youtube",
			shape: "landscape",
			thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
		});
		expect(watch?.kind === "provider" && watch.embedUrl).toBe(
			"https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&start=90"
		);
		expect(parseVideoLink("https://youtu.be/dQw4w9WgXcQ")).toMatchObject({
			id: "dQw4w9WgXcQ",
		});
		expect(
			parseVideoLink("https://youtube.com/shorts/dQw4w9WgXcQ")
		).toMatchObject({
			shape: "portrait",
		});
		expect(
			parseVideoLink("https://m.youtube.com/embed/dQw4w9WgXcQ")
		).toMatchObject({
			provider: "youtube",
		});
	});

	test("Vimeo and Loom links", () => {
		expect(parseVideoLink("https://vimeo.com/76979871")).toMatchObject({
			embedUrl: "https://player.vimeo.com/video/76979871?autoplay=1&dnt=1",
			provider: "vimeo",
		});
		expect(
			parseVideoLink(
				"https://www.loom.com/share/0281766fa2d04bb788eaf19e65135184"
			)
		).toMatchObject({
			embedUrl:
				"https://www.loom.com/embed/0281766fa2d04bb788eaf19e65135184?autoplay=1",
			provider: "loom",
		});
	});

	test("direct video files, signed URLs included", () => {
		expect(parseVideoLink("https://cdn.example.com/clip.MP4?sig=abc")).toEqual({
			kind: "file",
			src: "https://cdn.example.com/clip.MP4?sig=abc",
		});
		expect(parseVideoLink("http://localhost:7980/files/a.webm")).toEqual({
			kind: "file",
			src: "http://localhost:7980/files/a.webm",
		});
	});

	test("anything else stays a link", () => {
		for (const href of [
			"",
			"not a url",
			"http://example.com/clip.mp4",
			"javascript:alert(1)//.mp4",
			"https://user:pw@example.com/clip.mp4",
			"https://www.youtube.com/channel/UC123",
			"https://www.youtube.com/watch?v=short",
			"https://vimeo.com/about",
			"https://evil.example/youtube.com/watch?v=dQw4w9WgXcQ",
			"https://www.loom.com/share/not-an-id",
		]) {
			expect(parseVideoLink(href)).toBeNull();
		}
	});
});

describe("isVideoAttachment", () => {
	test("by type or by name", () => {
		expect(isVideoAttachment({ mimeType: "video/quicktime" })).toBe(true);
		expect(isVideoAttachment({ filename: "demo.mov" })).toBe(true);
		expect(
			isVideoAttachment({ filename: "notes.pdf", mimeType: "application/pdf" })
		).toBe(false);
	});
});
