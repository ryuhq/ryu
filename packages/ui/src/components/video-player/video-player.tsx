"use client";

/**
 * Ryu's video player: the vendored videocn player (MIT, see ./vendor/LICENSE)
 * with a start screen and a failure card around it.
 *
 * - Before the first play the frame shows the clip's first frame (or the
 *   poster), one round play button and a caption with the name and length.
 *   The control bar stays hidden until then, so an unplayed clip in a
 *   transcript reads as a picture, not as a toolbar.
 * - After the first play, videocn's own bar takes over: scrub, volume, speed,
 *   picture in picture, fullscreen and the keyboard shortcuts.
 * - If the browser cannot play the file (a codec it lacks, a dead link), the
 *   frame turns into a card with a download link instead of a black box.
 */

import { Download04Icon, Film01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { PlayIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { safeMediaUrl } from "../../lib/safe-media-url.ts";
import { cn } from "../../lib/utils.ts";
import type { ControlsOptions } from "./vendor/controls-options.ts";
import { formatTime } from "./vendor/format-time.ts";
import { VideoCn } from "./vendor/video-cn.tsx";

export interface VideoPlayerProps {
	className?: string;
	/**
	 * `intrinsic` (default): the frame takes the clip's own height for its
	 * width. `fill`: the frame fills a parent that already has a size, and the
	 * clip is letterboxed inside it.
	 */
	fit?: "fill" | "intrinsic";
	/** Fires once the element knows the clip's size and length. */
	onLoadedMetadata?: (video: HTMLVideoElement) => void;
	poster?: string;
	src: string;
	/** Shown on the start screen and read as the frame's name. */
	title?: string;
}

const STARTED_CONTROLS: ControlsOptions = {};
const UNSTARTED_CONTROLS: ControlsOptions = { visibility: "never" };

/**
 * Without a poster, Safari paints nothing until playback. A media fragment at
 * the first millisecond makes every engine decode and show the first frame.
 */
function withFirstFrame(src: string, hasPoster: boolean): string {
	if (
		hasPoster ||
		src.includes("#") ||
		src.startsWith("blob:") ||
		src.startsWith("data:")
	) {
		return src;
	}
	return `${src}#t=0.001`;
}

export function VideoPlayer({
	className,
	fit = "intrinsic",
	onLoadedMetadata,
	poster,
	src,
	title,
}: VideoPlayerProps) {
	const tl = useLiteralMessages();
	const safeSrc = safeMediaUrl(src);
	const safePoster = safeMediaUrl(poster) ?? undefined;
	const videoRef = useRef<HTMLVideoElement | null>(null);
	const onLoadedMetadataRef = useRef(onLoadedMetadata);
	onLoadedMetadataRef.current = onLoadedMetadata;

	const [started, setStarted] = useState(false);
	const [failed, setFailed] = useState(false);
	const [duration, setDuration] = useState<number | null>(null);

	const playerSrc = useMemo(
		() => (safeSrc ? withFirstFrame(safeSrc, Boolean(safePoster)) : null),
		[safeSrc, safePoster]
	);

	const attachVideo = useCallback((node: HTMLVideoElement | null) => {
		videoRef.current = node;
	}, []);

	useEffect(() => {
		setStarted(false);
		setFailed(false);
		setDuration(null);
		const video = videoRef.current;
		if (!(video && playerSrc)) {
			return;
		}
		const handleMetadata = () => {
			if (Number.isFinite(video.duration) && video.duration > 0) {
				setDuration(video.duration);
			}
			onLoadedMetadataRef.current?.(video);
		};
		const handlePlay = () => setStarted(true);
		const handleError = () => {
			if (video.error) {
				setFailed(true);
			}
		};
		if (video.readyState >= 1) {
			handleMetadata();
		}
		if (video.error) {
			setFailed(true);
		}
		video.addEventListener("loadedmetadata", handleMetadata);
		video.addEventListener("play", handlePlay);
		video.addEventListener("error", handleError);
		return () => {
			video.removeEventListener("loadedmetadata", handleMetadata);
			video.removeEventListener("play", handlePlay);
			video.removeEventListener("error", handleError);
		};
	}, [playerSrc]);

	const start = useCallback(() => {
		const video = videoRef.current;
		if (!video) {
			return;
		}
		// Focus moves to the frame so the keyboard shortcuts answer at once.
		video.parentElement?.focus({ preventScroll: true });
		video.play().catch(() => {
			// Autoplay policy or a failed load: the error listener or the
			// element's own state covers it, and the button stays for a retry.
		});
	}, []);

	if (!playerSrc || failed) {
		return (
			<div
				aria-label={title ?? tl("Video")}
				className={cn(
					"flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-muted px-4 py-6 text-center",
					fit === "fill" ? "size-full" : "aspect-video w-full",
					className
				)}
				data-slot="video-player-fallback"
				role="group"
			>
				<HugeiconsIcon
					aria-hidden="true"
					className="size-6 text-muted-foreground"
					icon={Film01Icon}
				/>
				<p className="font-medium text-foreground text-sm">
					{tl("Preview unavailable")}
				</p>
				{title ? (
					<p className="max-w-full truncate text-muted-foreground text-xs">
						{title}
					</p>
				) : null}
				{safeSrc ? (
					<a
						className="mt-1 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-medium text-primary text-xs outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
						download={true}
						href={safeSrc}
						rel="noopener noreferrer"
						target="_blank"
					>
						<HugeiconsIcon
							aria-hidden="true"
							className="size-3.5"
							icon={Download04Icon}
						/>
						{tl("Download video")}
					</a>
				) : null}
			</div>
		);
	}

	return (
		<div
			className={cn(
				"group/video relative isolate overflow-hidden rounded-xl",
				fit === "fill" && "size-full",
				className
			)}
			data-slot="video-player-frame"
			data-started={started ? "" : undefined}
		>
			<VideoCn
				className={cn(
					"rounded-[inherit] border-0",
					// A portrait clip or a phone makes a narrow bar. The clock and the
					// volume slider give way first (mute stays), then picture in
					// picture, so the buttons never overlap.
					"[&_[data-slot=video-player-time]]:@max-[17rem]:hidden",
					"[&_[data-slot=video-player-volume-slider]]:@max-[17rem]:hidden",
					"[&_[data-player-control=pip]]:@max-[14rem]:hidden",
					fit === "fill" &&
						"flex size-full items-center [&>video]:h-full [&>video]:object-contain"
				)}
				controls={started ? STARTED_CONTROLS : UNSTARTED_CONTROLS}
				poster={safePoster}
				ref={attachVideo}
				src={playerSrc}
			/>
			{started ? null : (
				<button
					aria-label={
						title ? `${tl("Play video")}: ${title}` : tl("Play video")
					}
					className="absolute inset-0 z-20 flex cursor-pointer items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
					data-slot="video-player-start"
					onClick={start}
					type="button"
				>
					{/* A floor of shade so the caption reads on a white frame. */}
					<span
						aria-hidden="true"
						className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-linear-to-t from-player-scrim to-transparent"
					/>
					<span
						aria-hidden="true"
						className="relative flex size-14 items-center justify-center rounded-full bg-black/55 text-white shadow-[0_6px_20px_oklch(0_0_0/0.35)] ring-1 ring-white/25 backdrop-blur-md transition-transform duration-200 ease-out group-hover/video:scale-105 motion-reduce:transition-none"
					>
						<PlayIcon className="ms-0.5 size-6 fill-current" />
					</span>
					{title || duration ? (
						<span
							aria-hidden="true"
							className="absolute inset-x-3 bottom-2.5 flex items-center gap-2 text-white text-xs"
						>
							{title ? (
								<span className="min-w-0 truncate font-medium">{title}</span>
							) : null}
							{duration ? (
								<span className="ms-auto shrink-0 rounded-md bg-black/50 px-1.5 py-0.5 font-medium tabular-nums">
									{formatTime(duration)}
								</span>
							) : null}
						</span>
					) : null}
				</button>
			)}
		</div>
	);
}
