"use client";

import { cn } from "@ryu/ui/lib/utils";
import type { ReactNode } from "react";
import {
	MeteorBoom,
	MeteorFall,
	MeteorLight,
	type MeteorStrike,
	useMeteorStrike,
} from "./release-meteor.tsx";
import {
	MovieSkyBoom,
	MovieSkyFalls,
	MovieSkyLight,
	useCloudBlast,
} from "./release-movie/sky-pieces.tsx";
import styles from "./release-theme.module.css";
import { heroSkyFor } from "./seasonal-sky.ts";
import type { Season } from "./seasons.ts";

// The temporary site theme for a music video release (`marketing.release_theme`):
// the release's painted sky with drifting clouds behind the landing hero, and the
// painted Ryu as the brand mark (release-mark.tsx). The layers are static images rendered from the
// film (tools/ryu-pdoom-gauge-film, `?layer=`), served from
// public/content/release/pdoom, and only CSS moves them. To retire the theme,
// turn the flag off; to remove it, delete this file, its stylesheet, its assets
// and the props that pass it.

const RELEASE_ASSETS = "/content/release/pdoom";
// Bump when the painted layers are re-exported, so browsers drop cached copies.
const ASSET_VERSION = "5";

// Back to front.
const BANDS = [
	{ band: "far", image: "far" },
	{ band: "mid", image: "mid" },
	{ band: "near", image: "near" },
] as const;

const TONES = [
	// The theme picks the tone in CSS (the `dark` variant), so the first paint
	// already matches it: the server cannot know the visitor's theme.
	{ tone: "day", visibility: "dark:hidden" },
	{ tone: "night", visibility: "hidden dark:block" },
] as const;

// The night stars come in six painted groups laid over the plate in the same
// frame; each fades in and out on its own cycle (and the field drifts slowly),
// so every star twinkles out of step with its neighbours.
const STAR_GROUPS = [
	{ group: 0, duration: "2.6s", delay: "0s" },
	{ group: 1, duration: "3.4s", delay: "-1.1s" },
	{ group: 2, duration: "4.1s", delay: "-2.7s" },
	{ group: 3, duration: "2.9s", delay: "-0.6s" },
	{ group: 4, duration: "3.8s", delay: "-3.2s" },
	{ group: 5, duration: "4.6s", delay: "-1.9s" },
] as const;

// Shooting stars: each crosses the upper sky once per long cycle, so one shows
// only now and then. Positions are fractions of the hero.
const METEORS = [
	{ top: "9%", left: "72%", duration: "7s", delay: "1s" },
	{ top: "18%", left: "44%", duration: "9.5s", delay: "4s" },
	{ top: "6%", left: "88%", duration: "12s", delay: "7s" },
	{ top: "24%", left: "62%", duration: "15s", delay: "10s" },
] as const;

function NightLights() {
	return (
		<>
			{STAR_GROUPS.map(({ group, duration, delay }) => (
				<img
					alt=""
					className={cn(styles.plate, styles.stars)}
					data-release-stars={group}
					decoding="async"
					key={group}
					src={`${RELEASE_ASSETS}/stars-${group}.webp?v=${ASSET_VERSION}`}
					style={{
						animationDelay: `${delay}, 0s`,
						animationDuration: `${duration}, 90s`,
					}}
				/>
			))}
			{METEORS.map(({ top, left, duration, delay }) => (
				<span
					className={styles.meteor}
					data-release-meteor=""
					key={left}
					style={{
						animationDelay: delay,
						animationDuration: duration,
						left,
						top,
					}}
				/>
			))}
		</>
	);
}

/** Cloud rows the movie's blasts shove. Only this wrapper follows the movie's
 * clock; the rows inside keep their identity and do not re-render. */
function CloudRows({ children }: { children: ReactNode }) {
	const blast = useCloudBlast();
	return (
		<div className="absolute inset-0" style={blast}>
			{children}
		</div>
	);
}

/** One tone of the sky, back to front: plate, stars, the meteor's fall, the far
 * clouds, the explosion rising behind the nearer clouds, then their light and
 * the season's tint over all of it. */
function SkyTone({
	season,
	strike,
	tone,
	visibility,
}: {
	season: Season | null;
	strike: MeteorStrike;
	tone: "day" | "night";
	visibility: string;
}) {
	const band = (name: (typeof BANDS)[number]) => (
		<div
			className={cn(styles.band, styles[name.band])}
			data-release-band={name.band}
			key={name.band}
			style={{
				backgroundImage: `url(${RELEASE_ASSETS}/cloud-${name.image}-${tone}.webp?v=${ASSET_VERSION})`,
			}}
		/>
	);
	const [far, ...nearer] = BANDS;
	const tint = season
		? heroSkyFor(season, tone === "night" ? "dark" : "light").colors
		: null;
	return (
		<div
			className={cn(styles.sky, "absolute inset-0", visibility)}
			data-release-tone={tone}
		>
			<img
				alt=""
				className={styles.plate}
				decoding="async"
				src={`${RELEASE_ASSETS}/sky-${tone}.webp?v=${ASSET_VERSION}`}
			/>
			{tone === "night" ? <NightLights /> : null}
			<MeteorFall strike={strike} />
			<MovieSkyBoom far />
			<MovieSkyFalls />
			<CloudRows>{band(far)}</CloudRows>
			<MeteorBoom strike={strike} />
			<MovieSkyBoom />
			<CloudRows>{nearer.map(band)}</CloudRows>
			<MeteorLight strike={strike} />
			<MovieSkyLight />
			{tint ? (
				<div
					className={styles.seasonTint}
					data-release-season={season ?? undefined}
					style={{
						background: `linear-gradient(to bottom, ${tint[0]}, ${tint[1]} 60%, ${tint[3]})`,
					}}
				/>
			) : null}
		</div>
	);
}

/** The release's painted sky, its cloud bands drifting, as a decorative layer.
 * A season (seasons.ts) tints it; its particles and picker stay the hero's. */
export function ReleaseHeroSky({
	className,
	season = null,
}: {
	className?: string;
	season?: Season | null;
}) {
	const strike = useMeteorStrike();
	return (
		<div
			aria-hidden="true"
			className={cn(
				"pointer-events-none absolute inset-0 overflow-hidden",
				className
			)}
			data-release-sky=""
		>
			{TONES.map(({ tone, visibility }) => (
				<SkyTone
					key={tone}
					season={season}
					strike={strike}
					tone={tone}
					visibility={visibility}
				/>
			))}
		</div>
	);
}
