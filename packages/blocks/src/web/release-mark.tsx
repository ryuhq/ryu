"use client";

import { useEffect, useRef, useState } from "react";
import { movieReady, requestMoviePlay } from "./release-movie/bus.ts";
import styles from "./release-theme.module.css";

// The painted Ryu that stands in for the logo while the release theme runs. The
// body is a painted image without eyes; the eyes are drawn on top so they can
// follow the pointer and blink like the regular logo's, and the whole mark
// floats gently. Eye positions are fractions of the square image, measured from
// the film's layer export (tools/ryu-pdoom-gauge-film `?layer=ryubody`).

const RELEASE_ASSETS = "/content/release/pdoom";
const EYES = [
	{ x: 0.653, y: 0.316 },
	{ x: 0.758, y: 0.316 },
] as const;
const EYE_WIDTH = 0.072;
const EYE_HEIGHT = 0.142;
/** How far the eyes may travel toward the pointer, as a fraction of the mark. */
const GAZE_REACH = 0.05;

/** Where the eyes look: a unit offset toward the pointer, at rest looking right. */
export function gazeToward(
	centerX: number,
	centerY: number,
	pointerX: number,
	pointerY: number
): { x: number; y: number } {
	const dx = pointerX - centerX;
	const dy = pointerY - centerY;
	const length = Math.hypot(dx, dy);
	if (length < 1) {
		return { x: 0, y: 0 };
	}
	// Close to the mark the eyes look only part of the way.
	const pull = Math.min(1, length / 160);
	return { x: (dx / length) * pull, y: (dy / length) * pull };
}

export function ReleaseMark({
	playsMovie = false,
	size = 28,
}: {
	/** The header's mark: on a page whose hero can play the release movie, a
	 * click starts it (and this Ryu flies down into it) instead of following
	 * the logo link. */
	playsMovie?: boolean;
	size?: number;
}) {
	const root = useRef<HTMLSpanElement>(null);
	const [gaze, setGaze] = useState({ x: 0.6, y: 0 });
	const [blink, setBlink] = useState(false);

	useEffect(() => {
		if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
			return;
		}
		let frame = 0;
		const follow = (event: PointerEvent) => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				const rect = root.current?.getBoundingClientRect();
				if (rect) {
					setGaze(
						gazeToward(
							rect.left + rect.width / 2,
							rect.top + rect.height / 2,
							event.clientX,
							event.clientY
						)
					);
				}
			});
		};
		let blinkTimer: ReturnType<typeof setTimeout>;
		const scheduleBlink = () => {
			blinkTimer = setTimeout(
				() => {
					setBlink(true);
					setTimeout(() => setBlink(false), 140);
					scheduleBlink();
				},
				3200 + Math.random() * 2400
			);
		};
		scheduleBlink();
		window.addEventListener("pointermove", follow, { passive: true });
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(blinkTimer);
			window.removeEventListener("pointermove", follow);
		};
	}, []);

	return (
		<span
			aria-hidden="true"
			className={styles.mark}
			data-release-mark=""
			onClick={(event) => {
				if (playsMovie && movieReady()) {
					event.preventDefault();
					event.stopPropagation();
					requestMoviePlay();
				}
			}}
			ref={root}
			style={{ height: size, width: size }}
		>
			<img
				alt=""
				height={size}
				src={`${RELEASE_ASSETS}/ryu-body.webp`}
				width={size}
			/>
			{EYES.map((eye) => (
				<span
					className={styles.eye}
					key={eye.x}
					style={{
						left: `${(eye.x - EYE_WIDTH / 2 + gaze.x * GAZE_REACH) * 100}%`,
						top: `${(eye.y - EYE_HEIGHT / 2 + gaze.y * GAZE_REACH) * 100}%`,
						width: `${EYE_WIDTH * 100}%`,
						height: `${EYE_HEIGHT * 100}%`,
						transform: blink ? "scaleY(0.12)" : undefined,
					}}
				/>
			))}
		</span>
	);
}
