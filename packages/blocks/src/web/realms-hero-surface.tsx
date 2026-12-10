"use client";

import { useMounted } from "@ryu/ui/hooks/use-mounted.ts";
import { cn } from "@ryu/ui/lib/utils";
import { useTheme } from "next-themes";
import {
	type ComponentProps,
	type ComponentType,
	lazy,
	Suspense,
	useEffect,
	useState,
} from "react";
import { DownloadMenu } from "./download-menu.tsx";
import { HERO_HEADLINE, HERO_SUBLINE } from "./hero-copy.ts";
import { HeroSky } from "./hero-sky.tsx";
import { LandingDownloadBeam } from "./landing-download-beam.tsx";
import { ProgressiveBlur } from "./progressive-blur.tsx";
import styles from "./realms-hero.module.css";
import { MovieControls } from "./release-movie/controls.tsx";
import {
	MovieCard,
	MovieConstellation,
	MovieGauge,
	MovieRyu,
	MovieScreenLight,
} from "./release-movie/movie-front.tsx";
import { ReleaseMovieProvider } from "./release-movie/movie-provider.tsx";
import {
	MovieHeadline,
	MovieShake,
	MovieWreck,
} from "./release-movie/wreck.tsx";
import { ReleaseHeroSky } from "./release-theme.tsx";
import { SeasonalParticles } from "./seasonal-particles.tsx";
import { heroBeamFor, heroSkyFor } from "./seasonal-sky.ts";
import { SetupRyuButton } from "./setup-ryu-button.tsx";
import { useLandingSeason } from "./use-landing-season.ts";
import { whenBrowserIdle } from "./when-browser-idle.ts";

// The season picker (with its motion animations) is a small floating control,
// so it loads once the browser is idle instead of during hydration. A failed
// chunk leaves the hero without it rather than breaking the page.
type SeasonalPickerProps = ComponentProps<
	typeof import("./seasonal-picker.tsx").SeasonalPicker
>;
const NoSeasonalPicker = (_props: SeasonalPickerProps) => null;
const SeasonalPicker = lazy(
	(): Promise<{ default: ComponentType<SeasonalPickerProps> }> =>
		import("./seasonal-picker.tsx").then(
			(module) => ({ default: module.SeasonalPicker }),
			() => ({ default: NoSeasonalPicker })
		)
);

const HEADLINE = HERO_HEADLINE;

function useBrowserIdle(): boolean {
	const [idle, setIdle] = useState(false);
	useEffect(() => whenBrowserIdle(() => setIdle(true)), []);
	return idle;
}

/**
 * The homepage hero's sky, headline and download actions: the client part of
 * RealmsHero (the seasonal sky follows the visitor's calendar and pick, and
 * turns from morning to night with the theme).
 */
export function RealmsHeroSurface({
	releaseTheme = false,
}: {
	/** The music video release theme: its painted sky replaces the shader sky. */
	releaseTheme?: boolean;
} = {}) {
	// Seasonal themes (see seasons.ts) tint the sky and add a particle layer,
	// over the release theme's painted sky too.
	const season = useLandingSeason();
	const { resolvedTheme } = useTheme();
	const idle = useBrowserIdle();
	// The server cannot know the visitor's theme, so the first client render
	// draws the same (day) sky as the server HTML and the theme applies once
	// mounted; reading it earlier made the sky's attributes differ on hydration.
	const mounted = useMounted();
	const { colors: sky, night } = heroSkyFor(
		season,
		mounted ? resolvedTheme : undefined
	);
	return (
		<ReleaseMovieProvider enabled={releaseTheme}>
			{season ? <SeasonalParticles season={season} /> : null}
			<section
				className="relative isolate overflow-hidden text-foreground"
				data-release-theme={releaseTheme ? "" : undefined}
				data-season={season ?? undefined}
				data-sky={night ? "night" : "day"}
				data-testid="hero-surface"
			>
				{releaseTheme ? (
					<>
						{/* The release movie (release-movie/): its sky pieces live
						    inside ReleaseHeroSky; the actors, cards, gauge and
						    controls sit over it. */}
						<MovieShake className="absolute inset-0 z-0">
							<ReleaseHeroSky season={season} />
						</MovieShake>
						<MovieConstellation />
						<MovieCard />
						<MovieRyu />
						<MovieGauge />
						<MovieControls />
						<MovieScreenLight />
					</>
				) : (
					<HeroSky className="z-0" colors={sky} night={night} />
				)}
				{season === "halloween" && night ? (
					<div
						aria-hidden="true"
						className={cn(styles.horizon, "pointer-events-none absolute z-[1]")}
					/>
				) : null}
				<ProgressiveBlur
					blurAmount="12px"
					className="z-[1]"
					height="220px"
					position="bottom"
				/>
				{idle ? (
					<Suspense fallback={null}>
						<SeasonalPicker
							className="absolute end-4 bottom-4 z-[3]"
							season={season}
						/>
					</Suspense>
				) : null}
				{/* Capped at 740px, short of a full screen, so the partner strip and
				    the product cards peek in above the fold and invite the scroll.
				    On a short screen it is the viewport less 4rem and the
				    announcement bar (the web app publishes that bar's full height as
				    --site-announcement-height, 0 with no bar). `svh` is the viewport
				    with the mobile URL bar shown, so the height never jumps as the
				    bar collapses. Content taller than that sets its own height
				    (min, not fixed). On a phone the extra top padding starts the
				    headline below the header's 176px blur band. */}
				<div
					className="relative z-[2] mx-auto flex min-h-[min(740px,calc(100svh-4rem-var(--site-announcement-height,0px)))] max-w-[96rem] flex-col items-center justify-center gap-9 overflow-hidden px-6 pt-40 pb-20 text-center md:pt-20"
					data-testid="hero-viewport"
				>
					<div className="flex flex-col items-center gap-6">
						<h1
							className={cn(
								styles.heading,
								"!font-medium !leading-none !tracking-tighter mx-auto w-full max-w-[88rem] text-balance text-center"
							)}
						>
							{releaseTheme ? (
								<span
									style={{ fontKerning: "none", fontVariantLigatures: "none" }}
								>
									<MovieHeadline text={HEADLINE} />
								</span>
							) : (
								HEADLINE
							)}
						</h1>
						<p
							className="mx-auto max-w-[42rem] text-balance text-base text-foreground/80 leading-relaxed md:text-lg"
							data-testid="hero-subline"
						>
							{HERO_SUBLINE}
						</p>
					</div>
					<div className="flex flex-col items-center gap-4">
						<div className="flex flex-wrap items-center justify-center gap-3">
							<MovieWreck index={0}>
								<LandingDownloadBeam
									borderRadius={28}
									colorVariant={heroBeamFor(season, night)}
									testId="landing-download-beam"
									theme={night ? "dark" : "light"}
								>
									<DownloadMenu
										label="Download"
										showOsLogo
										showSeparator={false}
										size="lg"
										transparentBackground
										variant="outline"
									/>
								</LandingDownloadBeam>
							</MovieWreck>
							<MovieWreck index={1}>
								<SetupRyuButton />
							</MovieWreck>
						</div>
					</div>
				</div>
			</section>
		</ReleaseMovieProvider>
	);
}
