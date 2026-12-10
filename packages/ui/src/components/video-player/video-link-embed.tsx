"use client";

/**
 * A video link shown as a player in chat.
 *
 * A direct file plays in Ryu's own player. A YouTube, Vimeo or Loom page
 * shows a still and a play button first; the provider's iframe loads only
 * when the reader presses play, so a transcript with ten links does not
 * open ten third-party players (or their trackers) up front.
 */

import { LinkSquare02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { PlayIcon } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useState } from "react";
import { cn } from "../../lib/utils.ts";
import {
	type ProviderVideoLink,
	type VideoLink,
	videoProviderName,
} from "./video-link.ts";
import { VideoPlayer } from "./video-player.tsx";

/** The longest edge a chat video takes, the same budget as a chat image. */
const MAX_EDGE = 360;

function fileTitle(src: string): string | undefined {
	try {
		const name = new URL(src).pathname.split("/").filter(Boolean).pop();
		return name ? decodeURIComponent(name) : undefined;
	} catch {
		return undefined;
	}
}

/** Each provider's still sits on its own tone (theme tokens in colors.css),
 * so a missing thumbnail still says where the video lives. */
const PROVIDER_TONES = {
	loom: "bg-video-loom",
	vimeo: "bg-video-vimeo",
	youtube: "bg-video-youtube",
} as const satisfies Record<ProviderVideoLink["provider"], string>;

/** `frame-src`, or the `child-src` / `default-src` it falls back to. */
function isFrameDirective(directive: string): boolean {
	return (
		directive === "frame-src" ||
		directive === "child-src" ||
		directive === "default-src"
	);
}

interface EmbedFrameStyle extends CSSProperties {
	"--video-embed-max-width": string;
}

function ProviderEmbed({
	link,
	onOpenLink,
}: {
	link: ProviderVideoLink;
	onOpenLink?: (url: string) => void;
}) {
	const tl = useLiteralMessages();
	const [playing, setPlaying] = useState(false);
	const [blocked, setBlocked] = useState(false);
	const [thumbnailFailed, setThumbnailFailed] = useState(false);

	const openInBrowser = useCallback(() => {
		if (onOpenLink) {
			onOpenLink(link.url);
			return;
		}
		window.open(link.url, "_blank", "noopener,noreferrer");
	}, [link.url, onOpenLink]);

	// A build whose content policy allows no outside frames (the standalone
	// desktop build) refuses the provider's player. The still comes back and
	// play opens the page in the browser instead of leaving an empty frame.
	useEffect(() => {
		if (!playing) {
			return;
		}
		const embedOrigin = new URL(link.embedUrl).origin;
		const handleViolation = (event: SecurityPolicyViolationEvent) => {
			if (
				isFrameDirective(event.effectiveDirective) &&
				event.blockedURI.startsWith(embedOrigin)
			) {
				setBlocked(true);
				setPlaying(false);
				openInBrowser();
			}
		};
		document.addEventListener("securitypolicyviolation", handleViolation);
		return () => {
			document.removeEventListener("securitypolicyviolation", handleViolation);
		};
	}, [link.embedUrl, openInBrowser, playing]);
	const name = videoProviderName(link.provider);
	const portrait = link.shape === "portrait";
	const style: EmbedFrameStyle = {
		"--video-embed-max-width": `${portrait ? Math.round((MAX_EDGE * 9) / 16) : MAX_EDGE}px`,
	};
	const showThumbnail = link.thumbnailUrl && !thumbnailFailed;

	return (
		<div
			className={cn(
				"group/embed relative isolate w-full max-w-(--video-embed-max-width) overflow-hidden rounded-xl",
				PROVIDER_TONES[link.provider],
				portrait ? "aspect-9/16" : "aspect-video"
			)}
			data-provider={link.provider}
			data-slot="video-link-embed"
			style={style}
		>
			{playing ? (
				<iframe
					allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
					allowFullScreen
					className="absolute inset-0 size-full border-0"
					referrerPolicy="strict-origin-when-cross-origin"
					src={link.embedUrl}
					title={name}
				/>
			) : (
				<>
					{showThumbnail ? (
						<img
							alt=""
							className="absolute inset-0 size-full object-cover"
							decoding="async"
							loading="lazy"
							onError={() => setThumbnailFailed(true)}
							src={link.thumbnailUrl}
						/>
					) : (
						<span
							aria-hidden="true"
							className="absolute inset-0 bg-[radial-gradient(120%_90%_at_30%_10%,oklch(1_0_0/0.18),transparent_60%)]"
						/>
					)}
					<button
						aria-label={`${tl("Play video")}: ${name}`}
						className="absolute inset-0 z-10 flex cursor-pointer items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
						onClick={blocked ? openInBrowser : () => setPlaying(true)}
						type="button"
					>
						<span
							aria-hidden="true"
							className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-linear-to-t from-player-scrim to-transparent"
						/>
						<span
							aria-hidden="true"
							className="relative flex size-14 items-center justify-center rounded-full bg-black/55 text-white shadow-[0_6px_20px_oklch(0_0_0/0.35)] ring-1 ring-white/25 backdrop-blur-md transition-transform duration-200 ease-out group-hover/embed:scale-105 motion-reduce:transition-none"
						>
							<PlayIcon className="ms-0.5 size-6 fill-current" />
						</span>
						<span
							aria-hidden="true"
							className="absolute start-3 bottom-2.5 font-medium text-white text-xs"
						>
							{name}
						</span>
					</button>
					<a
						aria-label={tl("Open in browser")}
						className="absolute end-2 bottom-2 z-20 flex size-7 items-center justify-center rounded-lg bg-black/50 text-white opacity-80 outline-none transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
						href={link.url}
						onClick={
							onOpenLink
								? (event) => {
										event.preventDefault();
										onOpenLink(link.url);
									}
								: undefined
						}
						rel="noopener noreferrer"
						target="_blank"
						title={tl("Open in browser")}
					>
						<HugeiconsIcon
							aria-hidden="true"
							className="size-3.5"
							icon={LinkSquare02Icon}
						/>
					</a>
				</>
			)}
		</div>
	);
}

/** A direct file. A portrait clip narrows instead of growing tall, so both
 * edges stay within the same budget an attached video gets. */
function FileEmbed({ className, src }: { className?: string; src: string }) {
	const [maxWidth, setMaxWidth] = useState(MAX_EDGE);
	const handleLoadedMetadata = useCallback((video: HTMLVideoElement) => {
		const { videoHeight, videoWidth } = video;
		setMaxWidth(
			videoWidth > 0 && videoHeight > videoWidth
				? Math.round(MAX_EDGE * (videoWidth / videoHeight))
				: MAX_EDGE
		);
	}, []);
	const style: EmbedFrameStyle = {
		"--video-embed-max-width": `${maxWidth}px`,
	};

	return (
		<div
			className={cn("my-2 w-full max-w-(--video-embed-max-width)", className)}
			data-slot="video-file-embed"
			style={style}
		>
			<VideoPlayer
				onLoadedMetadata={handleLoadedMetadata}
				src={src}
				title={fileTitle(src)}
			/>
		</div>
	);
}

export function VideoLinkEmbed({
	className,
	link,
	onOpenLink,
}: {
	className?: string;
	link: VideoLink;
	onOpenLink?: (url: string) => void;
}) {
	if (link.kind === "provider") {
		return (
			<div className={cn("my-2", className)}>
				<ProviderEmbed link={link} onOpenLink={onOpenLink} />
			</div>
		);
	}
	return <FileEmbed className={className} src={link.src} />;
}
