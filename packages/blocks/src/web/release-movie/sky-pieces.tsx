"use client";

import type { CSSProperties } from "react";
import { BOOM_FRAMES, boomFrameSrc, MeteorSprite } from "../release-meteor.tsx";
import { useMovieTime } from "./clock.ts";
import { Planet } from "./planet.tsx";
import styles from "./release-movie.module.css";
import {
	chaosBooms,
	chaosFlashes,
	chaosStars,
	cloudShove,
	FOOM_X,
	foomBolide,
	foomBoomFrame,
	foomFlash,
	foomSmoke,
	HORIZON_Y,
} from "./timeline.ts";

// The movie's pieces that live inside the painted sky, between its layers
// (release-theme.tsx), so they fall behind the clouds and burn beyond the
// horizon: drawn behind the far clouds (MovieSkyFalls), between the cloud rows
// (MovieSkyBoom), and as light over the clouds (MovieSkyLight).

/** The lost shooting stars and the big meteor, falling toward the horizon. */
export function MovieSkyFalls() {
	const t = useMovieTime();
	if (t === null) {
		return null;
	}
	const bolide = foomBolide(t);
	return (
		<>
			{chaosStars(t).map((star) => (
				<span
					className={styles.fallingStar}
					data-movie-star={star.label}
					key={star.key}
					style={{
						left: `${star.x}%`,
						opacity: star.opacity,
						top: `${star.y}%`,
						transform: `scale(${star.scale})`,
					}}
				>
					<MeteorSprite angle={75} width="11rem" />
					<Planet piece={star.label} size="1.6rem" />
					<span className={styles.fallingLabel}>{star.label}</span>
				</span>
			))}
			{bolide ? (
				<span
					className={styles.foom}
					data-movie-foom=""
					style={{
						left: `${bolide.x}%`,
						top: `${bolide.y}%`,
						transform: `scale(${bolide.scale})`,
					}}
				>
					<MeteorSprite angle={40} width="16rem" />
				</span>
			) : null}
		</>
	);
}

/** The explosions rising from beyond the horizon. `far` draws the lost stars'
 * small ones, behind even the far clouds and sunk below the horizon, so only
 * their plumes rise over it; otherwise the big one, between the cloud rows. */
export function MovieSkyBoom({ far = false }: { far?: boolean }) {
	const t = useMovieTime();
	if (t === null) {
		return null;
	}
	const booms = far
		? chaosBooms(t, BOOM_FRAMES).map((boom) => ({
				...boom,
				size: 0.42,
				sink: 0.08,
			}))
		: [];
	const foom = far ? null : foomBoomFrame(t, BOOM_FRAMES);
	if (foom !== null) {
		booms.push({ key: "foom", x: FOOM_X, frame: foom, size: 0.95, sink: 0 });
	}
	return (
		<>
			{booms.map((boom) => (
				<img
					alt=""
					className={styles.boom}
					data-movie-boom={boom.key}
					key={boom.key}
					src={boomFrameSrc(boom.frame)}
					style={
						{
							"--boom": boom.size,
							"--sink": boom.sink,
							left: `calc(${boom.x}% - var(--fh) * 0.8889 * var(--boom))`,
						} as CSSProperties
					}
				/>
			))}
		</>
	);
}

/** Light over the clouds: each lost star burning up, the big impact, its smoke. */
export function MovieSkyLight() {
	const t = useMovieTime();
	if (t === null) {
		return null;
	}
	const flash = foomFlash(t);
	const smoke = foomSmoke(t);
	return (
		<>
			{chaosFlashes(t).map((glow) => (
				<span
					className={styles.horizonGlow}
					key={glow.key}
					style={{
						left: `${glow.x}%`,
						opacity: glow.strength,
						top: `${HORIZON_Y}%`,
					}}
				/>
			))}
			{flash > 0 ? (
				<span
					className={styles.impactGlow}
					style={{ left: `${FOOM_X}%`, opacity: flash, top: `${HORIZON_Y}%` }}
				/>
			) : null}
			{smoke > 0 ? (
				<span
					className={styles.smoke}
					style={{ left: `${FOOM_X}%`, opacity: smoke, top: `${HORIZON_Y}%` }}
				/>
			) : null}
		</>
	);
}

/** The cloud sea's response to the blasts: spread outward from the impact and
 * bounced, as a style for a wrapper around the cloud rows. */
export function useCloudBlast(): CSSProperties | undefined {
	const t = useMovieTime();
	if (t === null) {
		return undefined;
	}
	const shove = cloudShove(t);
	if (shove.stretch === 0 && shove.y === 0) {
		return undefined;
	}
	return {
		transform: `translateY(${shove.y}px) scale(${1 + shove.stretch}, ${1 - shove.stretch * 0.4})`,
		transformOrigin: `${shove.x}% ${HORIZON_Y}%`,
	};
}
