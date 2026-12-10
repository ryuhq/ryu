import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { HERO_HEADLINE } from "./hero-copy.ts";
import RealmsHero from "./realms-hero.tsx";
import { ReleaseHeroSky } from "./release-theme.tsx";

test("the release sky layers the painted sky and three drifting cloud bands, day and night", () => {
	// Both tones render; the `dark` variant shows one, so the first paint matches the theme.
	const day = renderToStaticMarkup(<ReleaseHeroSky />);
	expect(day).toMatch(/class="[^"]*dark:hidden[^"]*" data-release-tone="day"/);
	expect(day).toMatch(
		/class="[^"]*hidden dark:block[^"]*" data-release-tone="night"/
	);
	expect(day).toContain('src="/content/release/pdoom/sky-day.webp?v=5"');
	for (const band of ["far", "mid", "near"]) {
		expect(day).toContain(`data-release-band="${band}"`);
		expect(day).toContain(`/content/release/pdoom/cloud-${band}-day.webp`);
	}
	expect(day).toContain('aria-hidden="true"');
	const night = day;
	expect(night).toContain('src="/content/release/pdoom/sky-night.webp?v=5"');
	expect(night).toContain("/content/release/pdoom/cloud-near-night.webp");
	// Only the night sky has the twinkling star groups and the shooting stars.
	for (const group of [0, 1, 2, 3, 4, 5]) {
		expect(night).toContain(`/content/release/pdoom/stars-${group}.webp`);
	}
	expect(night.match(/data-release-stars=/g)).toHaveLength(6);
	expect(night.match(/data-release-meteor=/g)).toHaveLength(4);
});

test("a season tints the release sky in both tones; no season leaves it untinted", () => {
	const plain = renderToStaticMarkup(<ReleaseHeroSky />);
	expect(plain).not.toContain("data-release-season");
	const halloween = renderToStaticMarkup(<ReleaseHeroSky season="halloween" />);
	expect(halloween.match(/data-release-season="halloween"/g)).toHaveLength(2);
	// The day tone takes the season's morning zenith, the night tone its night one.
	expect(halloween).toContain("#de8549");
	expect(halloween).toContain("#0d0718");
});

test("the release theme replaces the shader sky on the landing hero", () => {
	const themed = renderToStaticMarkup(<RealmsHero releaseTheme />);
	expect(themed).toContain("data-release-theme");
	expect(themed).toContain("data-release-sky");
	expect(themed).toContain(HERO_HEADLINE);

	const regular = renderToStaticMarkup(<RealmsHero />);
	expect(regular).not.toContain("data-release-theme");
	expect(regular).not.toContain("data-release-sky");
});
