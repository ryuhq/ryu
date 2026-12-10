"use client";

/**
 * An agent reply with two or more finished images in a row shows them on one
 * carousel ring instead of a stack of frames. A generation still running, or
 * one that failed, breaks the run and keeps its own frame with status and
 * retry.
 */

import { safeMediaUrl } from "@ryu/ui/lib/safe-media-url.ts";
import type React from "react";
import { ImageCarousel } from "./image-carousel.tsx";
import type { LightboxImage } from "./image-lightbox.tsx";
import {
	getAssistantImageMeta,
	getImageGenerationPart,
} from "./utils/live-media-observations.ts";
import type { RenderedSdkPart } from "./utils/sdk-tool-observations.ts";

/**
 * The finished images that start at `start` and follow on without a break:
 * plain image parts, and generated images that are complete with a URL. Each
 * URL is passed through `safeMediaUrl`; one that fails ends the run.
 */
export function collectFinishedImageRun(
	parts: readonly RenderedSdkPart[],
	start: number
): { filename?: string; url: string }[] {
	const run: { filename?: string; url: string }[] = [];
	for (let j = start; j < parts.length; j++) {
		const part = parts[j];
		const generation = getImageGenerationPart(part);
		const image = generation ? null : getAssistantImageMeta(part);
		const rawUrl =
			generation?.status === "complete" ? generation.url : image?.url;
		const url = safeMediaUrl(rawUrl);
		if (!url) {
			break;
		}
		run.push({ filename: image?.filename ?? generation?.prompt, url });
	}
	return run;
}

/**
 * The ring for the run of finished images at `start`, and how many parts it
 * covers, or null when fewer than two images follow on from there.
 */
export function assistantImageRing(
	parts: readonly RenderedSdkPart[],
	start: number,
	messageId: string,
	onAnnotate?: (image: LightboxImage) => void
): { length: number; node: React.ReactNode } | null {
	const run = collectFinishedImageRun(parts, start);
	if (run.length < 2) {
		return null;
	}
	return {
		length: run.length,
		node: (
			<ImageCarousel
				align="start"
				images={run.map((image, offset) => ({
					filename: image.filename,
					id: `${messageId}-image-${start + offset}`,
					url: image.url,
				}))}
				key={`${messageId}-image-carousel-${start}`}
				onAnnotate={onAnnotate}
				sizing="fill"
			/>
		),
	};
}
