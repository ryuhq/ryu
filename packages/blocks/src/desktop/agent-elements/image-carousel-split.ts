/**
 * Which of a user message's attachments go on the image carousel ring and
 * which stay as tiles. Two or more usable images go on the ring; a single
 * image stays a tile, since a ring of one has nothing to turn. Files that are
 * not images, and images with no usable URL, always stay as tiles.
 */

import type { LightboxImage } from "./image-lightbox.tsx";

export function splitCarouselAttachments<
	A extends { isImage?: boolean; url?: string | null },
>(
	attachments: readonly A[],
	lightboxImages: readonly LightboxImage[]
): {
	carouselImages: LightboxImage[];
	showCarousel: boolean;
	tileAttachments: readonly A[];
} {
	const carouselImages = lightboxImages.filter((image) => image.url);
	const showCarousel = carouselImages.length >= 2;
	const tileAttachments = showCarousel
		? attachments.filter(
				(attachment) => !(attachment.isImage && attachment.url)
			)
		: attachments;
	return { carouselImages, showCarousel, tileAttachments };
}
