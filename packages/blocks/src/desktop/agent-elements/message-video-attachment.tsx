"use client";

import { VideoPlayer } from "@ryu/ui/components/video-player/video-player.tsx";
import { type CSSProperties, useCallback, useState } from "react";

/** The longest edge a video takes in the transcript, the image tile budget. */
const MAX_EDGE = 360;

interface FrameStyle extends CSSProperties {
	"--message-video-max-width": string;
}

/**
 * A video a person attached to their message, played in place. A portrait
 * clip narrows instead of growing tall, so both edges stay within the same
 * 360px an image gets.
 */
export function MessageVideoAttachment({
	filename,
	url,
}: {
	filename: string;
	url: string;
}) {
	const [maxWidth, setMaxWidth] = useState(MAX_EDGE);
	const handleLoadedMetadata = useCallback((video: HTMLVideoElement) => {
		const { videoHeight, videoWidth } = video;
		if (videoWidth > 0 && videoHeight > videoWidth) {
			setMaxWidth(Math.round(MAX_EDGE * (videoWidth / videoHeight)));
		}
	}, []);
	const style: FrameStyle = { "--message-video-max-width": `${maxWidth}px` };

	return (
		<div
			className="w-[min(var(--message-video-max-width),100%)]"
			data-testid="message-video-attachment"
			style={style}
		>
			<VideoPlayer
				onLoadedMetadata={handleLoadedMetadata}
				src={url}
				title={filename}
			/>
		</div>
	);
}
