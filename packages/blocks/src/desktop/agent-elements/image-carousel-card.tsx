"use client";

/**
 * One card on the image carousel ring, with its own press. A component per
 * card because the tilt is a pair of springs and a hook cannot be called per
 * item. The card keeps its picture's own ratio inside the ring's box.
 */

import { cn } from "@ryu/ui/lib/utils";
import type React from "react";
import { useRef, useState } from "react";
import styles from "./image-carousel.module.css";
import {
	BOX_H,
	BOX_W,
	clamp,
	PRESS_TILT,
	useSpring,
} from "./image-carousel-ring.ts";
import type { LightboxImage } from "./image-lightbox.tsx";

export interface CarouselCardProps {
	cardRef: (el: HTMLDivElement | null) => void;
	image: LightboxImage;
	isFront: boolean;
	off: boolean;
	onHeight: (height: number) => void;
	zoomable: boolean;
}

/* the card's size inside the ring's box, keeping the picture's ratio */
export function fitToBox(
	naturalWidth: number,
	naturalHeight: number
): { h: number; w: number } | null {
	if (naturalWidth <= 0 || naturalHeight <= 0) {
		return null;
	}
	const scale = Math.min(BOX_W / naturalWidth, BOX_H / naturalHeight);
	return {
		h: Math.round(naturalHeight * scale),
		w: Math.round(naturalWidth * scale),
	};
}

export function CarouselCard({
	cardRef,
	image,
	isFront,
	off,
	onHeight,
	zoomable,
}: CarouselCardProps) {
	const skin = useRef<HTMLDivElement | null>(null);
	const [pt, setPt] = useState({ x: 0, y: 0 });
	const [on, setOn] = useState(false);
	const [box, setBox] = useState({ h: BOX_H, w: BOX_W });
	const live = on && !off;
	const sx = useSpring(live ? pt.x : 0, off);
	const sy = useSpring(live ? pt.y : 0, off);
	const lit = useSpring(live ? 1 : 0, off);

	/* IT SINKS, IT DOES NOT LIFT: the point under the pointer goes
	   away and the far side comes up, so the card is being touched */
	const rx = -sy * PRESS_TILT;
	const ry = sx * PRESS_TILT;
	const px = ((sx + 1) / 2) * 100;
	const py = ((sy + 1) / 2) * 100;
	const dark = 0.22 * lit;
	const rim = 0.1 * lit;

	const handleLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
		const { naturalHeight, naturalWidth } = event.currentTarget;
		const fitted = fitToBox(naturalWidth, naturalHeight);
		if (fitted) {
			setBox(fitted);
			onHeight(fitted.h);
		}
	};

	const track = (event: React.PointerEvent<HTMLDivElement>) => {
		const el = skin.current;
		if (!el) {
			return;
		}
		const b = el.getBoundingClientRect();
		setPt({
			x: clamp(((event.clientX - b.left) / b.width) * 2 - 1, -1, 1),
			y: clamp(((event.clientY - b.top) / b.height) * 2 - 1, -1, 1),
		});
		setOn(true);
	};

	return (
		<div
			className={cn(styles.card, isFront && zoomable && styles.zoomable)}
			data-front={isFront}
			data-testid="message-image-attachment"
			onPointerCancel={() => setOn(false)}
			onPointerMove={track}
			onPointerOut={(event) => {
				const el = skin.current;
				const to = event.relatedTarget;
				if (!(el && to instanceof Node && el.contains(to))) {
					setOn(false);
				}
			}}
			ref={(el) => {
				skin.current = el;
				cardRef(el);
			}}
			style={{
				height: box.h,
				transform: `translateZ(${(-8 * lit).toFixed(2)}px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`,
				width: box.w,
			}}
		>
			<img
				alt={image.filename ?? ""}
				className={styles.image}
				draggable={false}
				onLoad={handleLoad}
				src={image.url}
			/>
			<span
				aria-hidden="true"
				className={styles.sheen}
				style={{
					backgroundImage: `radial-gradient(44% 36% at ${px.toFixed(1)}% ${py.toFixed(1)}%, rgba(9, 14, 28, ${dark.toFixed(3)}) 0%, rgba(9, 14, 28, 0) 100%), radial-gradient(54% 44% at ${(100 - px).toFixed(1)}% ${(100 - py).toFixed(1)}%, rgba(255, 255, 255, ${rim.toFixed(3)}) 0%, rgba(255, 255, 255, 0) 100%)`,
				}}
			/>
		</div>
	);
}
