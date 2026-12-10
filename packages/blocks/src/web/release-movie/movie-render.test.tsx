import { expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMovieClock, MovieClockContext } from "./clock.ts";
import { hashStart, MovieControls } from "./controls.tsx";
import { MovieCard, MovieConstellation, MovieGauge } from "./movie-front.tsx";
import { ReleaseMovieProvider } from "./movie-provider.tsx";
import { Planet } from "./planet.tsx";
import { MovieSkyBoom, MovieSkyFalls } from "./sky-pieces.tsx";
import {
	CATCH_START,
	CHAOS,
	chaosImpact,
	FOOM_IMPACT,
	LOOP,
} from "./timeline.ts";
import { MovieHeadline } from "./wreck.tsx";

/** Renders `node` with a movie clock seeked to `time`. */
function at(time: number, node: ReactNode) {
	const clock = createMovieClock(() => 0);
	clock.seek(time);
	return renderToStaticMarkup(
		<MovieClockContext.Provider value={clock}>
			{node}
		</MovieClockContext.Provider>
	);
}

test("without the release theme's clock, the movie draws nothing and the headline is plain", () => {
	const html = renderToStaticMarkup(
		<ReleaseMovieProvider enabled={false}>
			<MovieSkyFalls />
			<MovieGauge />
			<MovieControls />
			<MovieHeadline text="Open-source agentic infrastructure" />
		</ReleaseMovieProvider>
	);
	expect(html).toBe("Open-source agentic infrastructure");
});

test("each piece is its own painted planet", () => {
	expect(renderToStaticMarkup(<Planet piece="Models" size="2rem" />)).toContain(
		"/planets/models.webp"
	);
	expect(renderToStaticMarkup(<Planet piece="Apps" size="2rem" />)).toContain(
		"/planets/apps.webp"
	);
	expect(renderToStaticMarkup(<Planet piece="Nope" size="2rem" />)).toBe("");
});

test("the lost planets fall burning, then explode beyond the horizon", () => {
	const falling = at(CHAOS[0].at + 1, <MovieSkyFalls />);
	expect(falling).toContain('data-movie-star="Models"');
	expect(falling).toContain("/planets/models.webp");
	expect(at(chaosImpact(CHAOS[0].at) + 0.1, <MovieSkyBoom far />)).toContain(
		"boom-01.webp"
	);
	expect(at(FOOM_IMPACT + 0.1, <MovieSkyBoom />)).toContain(
		'data-movie-boom="foom"'
	);
});

test("the constellation and its cards show what Ryu does with each piece", () => {
	const placed = at(LOOP - 10, <MovieConstellation />);
	expect(placed.match(/data-movie-caught=/g)).toHaveLength(5);
	const card = at(CATCH_START + 3, <MovieCard />);
	expect(card).toContain("Gateway");
	expect(card).not.toContain(">Models<");
});

test("the headline splits into letters only while the page is wrecked", () => {
	expect(at(1, <MovieHeadline text="Ryu sky" />)).toBe("Ryu sky");
	const wrecked = at(FOOM_IMPACT + 2, <MovieHeadline text="Ryu sky" />);
	expect(wrecked).toContain("<span");
	expect(wrecked.replace(/<[^>]+>/g, "")).toBe("Ryu sky");
});

test("#movie starts the movie from the URL, optionally some seconds in", () => {
	expect(hashStart("#movie")).toBe(0);
	expect(hashStart("#movie=40")).toBe(40);
	expect(hashStart("#meteor")).toBeNull();
});
