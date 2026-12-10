import { describe, expect, it } from "bun:test";
import {
	LAUNCH_PROMO_MIN_MARGIN_RATIO,
	LAUNCH_PROMO_OFFER,
	launchPromoCells,
	launchPromoRows,
} from "./launch-promo.ts";
import {
	PLANS,
	TOPUP_POLAR_PROCESSING_BPS,
	TOPUP_POLAR_PROCESSING_FIXED_USD,
} from "./plans.ts";
import { nodeReserveFn } from "./provider-node-costs.ts";
import {
	SEASONAL_LIFETIME_PRICE_USD,
	SEASONAL_PROMO_OFFERS,
} from "./seasonal-promo.ts";

/**
 * THE ECONOMICS GUARD for the seasonal BF30 and CM30 codes, in the style of
 * `launch-promo-economics.test.ts`. In Polar both codes cover Ryu Pro, Max
 * and Teams monthly (the server applies them to those by itself), a subset of
 * LAUNCH_PROMO_OFFER.planIds. Every discounted month of all those plans,
 * regions and seat bands is held to LAUNCH_PROMO_MIN_MARGIN_RATIO with each
 * code's own discount, and no yearly term may qualify.
 */

const RESERVE = nodeReserveFn(new Date());

for (const offer of Object.values(SEASONAL_PROMO_OFFERS)) {
	describe(`${offer.code} discounted month economics`, () => {
		const cells = launchPromoCells(
			RESERVE,
			offer.interval,
			launchPromoRows(),
			offer.discountBasisPoints
		);

		it("is scoped to monthly terms, once", () => {
			expect(offer.interval).toBe("monthly");
			expect(offer.duration).toBe("once");
		});

		it("prices every eligible plan, region and seat band", () => {
			const plans = new Set(cells.map((cell) => cell.plan));
			for (const plan of LAUNCH_PROMO_OFFER.planIds) {
				expect(plans.has(plan)).toBe(true);
			}
		});

		it("keeps every discounted monthly period at or above the floor", () => {
			const losses = cells
				.filter((cell) => cell.marginRatio < LAUNCH_PROMO_MIN_MARGIN_RATIO)
				.map(
					(cell) =>
						`${cell.plan} v${cell.version} ${cell.region} ${cell.seats} seats: ${cell.marginUsd.toFixed(2)} USD`
				);
			expect(losses).toEqual([]);
		});

		it("would lose money on a yearly term (why no yearly product qualifies)", () => {
			const yearly = launchPromoCells(
				RESERVE,
				"yearly",
				launchPromoRows(),
				offer.discountBasisPoints
			);
			expect(yearly[0]?.marginUsd ?? 0).toBeLessThan(0);
		});
	});
}

describe("seasonal Desktop licence", () => {
	// The repo has no cost model for desktop-license (plan-margin.ts covers the
	// recurring plans only), so no margin is asserted here. What the repo does
	// price is Polar's processing fee: the seasonal sale must at least cover it.
	it("carries no managed inference and no pool to fund", () => {
		expect(PLANS["desktop-license"].managedInference).toBe(false);
	});

	it("keeps revenue after Polar's processing fee above zero", () => {
		const fee =
			SEASONAL_LIFETIME_PRICE_USD * (TOPUP_POLAR_PROCESSING_BPS / 10_000) +
			TOPUP_POLAR_PROCESSING_FIXED_USD;
		expect(SEASONAL_LIFETIME_PRICE_USD - fee).toBeGreaterThan(0);
	});
});
