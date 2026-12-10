import { describe, expect, test } from "bun:test";
import { splitCarouselAttachments } from "./image-carousel-split.ts";

// A user message's images go on the ring only when there are two or more with
// a usable URL; everything else stays a tile.

const pdf = { filename: "a.pdf", id: "f", isImage: false, url: "blob:pdf" };
const img = (id: string, url = `blob:${id}`) => ({
	filename: `${id}.png`,
	id,
	isImage: true,
	url,
});

describe("splitCarouselAttachments", () => {
	test("two images go on the ring and a file stays a tile", () => {
		const attachments = [img("a"), pdf, img("b")];
		const lightbox = [img("a"), img("b")];
		const split = splitCarouselAttachments(attachments, lightbox);
		expect(split.showCarousel).toBe(true);
		expect(split.carouselImages.map((image) => image.id)).toEqual(["a", "b"]);
		expect(split.tileAttachments).toEqual([pdf]);
	});

	test("one image stays a tile", () => {
		const attachments = [img("a"), pdf];
		const split = splitCarouselAttachments(attachments, [img("a")]);
		expect(split.showCarousel).toBe(false);
		expect(split.tileAttachments).toEqual(attachments);
	});

	test("an image whose URL was refused does not count toward the ring", () => {
		const attachments = [img("a"), img("b")];
		const split = splitCarouselAttachments(attachments, [
			img("a"),
			img("b", ""),
		]);
		expect(split.showCarousel).toBe(false);
		expect(split.tileAttachments).toEqual(attachments);
	});
});
