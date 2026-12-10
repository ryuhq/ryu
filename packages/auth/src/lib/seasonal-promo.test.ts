import { describe, expect, it } from "bun:test";
import { LAUNCH_PROMO_OFFER } from "./launch-promo.ts";
import {
	LIFETIME_LAUNCH_PRICE_USD,
	LIFETIME_LIST_PRICE_USD,
} from "./plan-core.ts";
import {
	isSeasonalServerWindowOpen,
	runningSeasonalCode,
	SEASONAL_LIFETIME_DISCOUNT_BASIS_POINTS,
	SEASONAL_LIFETIME_DISCOUNT_CENTS,
	SEASONAL_LIFETIME_PRICE_CENTS,
	SEASONAL_LIFETIME_PRICE_USD,
	SEASONAL_PROMO_OFFERS,
	seasonalCodeWindows,
	seasonalDates,
	seasonalPromoDismissKey,
	seasonalPromoForLocalDate,
	seasonalServerWindow,
} from "./seasonal-promo.ts";

/** "2026-11-27" for a calendar day (month shown 1-based). */
const iso = ({
	day,
	month,
	year,
}: {
	day: number;
	month: number;
	year: number;
}) =>
	`${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

describe("seasonalDates", () => {
	const expected: Record<number, [string, string]> = {
		2026: ["2026-11-27", "2026-11-30"],
		2027: ["2027-11-26", "2027-11-29"],
		2028: ["2028-11-24", "2028-11-27"],
		2029: ["2029-11-23", "2029-11-26"],
		2030: ["2030-11-29", "2030-12-02"],
	};
	for (const [year, [friday, monday]] of Object.entries(expected)) {
		it(`gives Black Friday ${friday} and Cyber Monday ${monday}`, () => {
			const dates = seasonalDates(Number(year));
			expect(iso(dates.blackFriday)).toBe(friday);
			expect(iso(dates.cyberMonday)).toBe(monday);
		});
	}

	it("always lands on a Friday after the fourth Thursday, and the Monday after", () => {
		for (let year = 2000; year <= 2100; year += 1) {
			const { blackFriday, cyberMonday } = seasonalDates(year);
			const friday = new Date(
				Date.UTC(blackFriday.year, blackFriday.month, blackFriday.day)
			);
			expect(friday.getUTCDay()).toBe(5);
			expect(blackFriday.month).toBe(10);
			expect(blackFriday.day).toBeGreaterThanOrEqual(23);
			expect(blackFriday.day).toBeLessThanOrEqual(29);
			const monday = new Date(
				Date.UTC(cyberMonday.year, cyberMonday.month, cyberMonday.day)
			);
			expect(monday.getUTCDay()).toBe(1);
			expect(monday.getTime() - friday.getTime()).toBe(3 * 86_400_000);
		}
	});
});

describe("server window", () => {
	it("opens Thursday 10:00 UTC and closes Tuesday 12:00 UTC", () => {
		const w2026 = seasonalServerWindow(2026);
		expect(w2026.opensAt.toISOString()).toBe("2026-11-26T10:00:00.000Z");
		expect(w2026.closesAt.toISOString()).toBe("2026-12-01T12:00:00.000Z");
		const w2030 = seasonalServerWindow(2030);
		expect(w2030.opensAt.toISOString()).toBe("2030-11-28T10:00:00.000Z");
		expect(w2030.closesAt.toISOString()).toBe("2030-12-03T12:00:00.000Z");
	});

	it("is exact to the second at both edges", () => {
		const open = (iso: string) => isSeasonalServerWindowOpen(new Date(iso));
		expect(open("2026-11-26T09:59:59.000Z")).toBe(false);
		expect(open("2026-11-26T10:00:00.000Z")).toBe(true);
		expect(open("2026-12-01T11:59:59.000Z")).toBe(true);
		expect(open("2026-12-01T12:00:00.000Z")).toBe(false);
		expect(open("2030-12-03T11:59:59.000Z")).toBe(true);
		expect(open("2030-12-03T12:00:00.000Z")).toBe(false);
	});

	it("stays shut on ordinary days and on an invalid clock", () => {
		expect(isSeasonalServerWindowOpen(new Date("2026-07-01T12:00:00Z"))).toBe(
			false
		);
		expect(isSeasonalServerWindowOpen(new Date("2026-11-25T12:00:00Z"))).toBe(
			false
		);
		expect(isSeasonalServerWindowOpen(new Date(Number.NaN))).toBe(false);
	});

	it("covers every local day of the four in every time zone from UTC-12 to UTC+14", () => {
		const { closesAt, opensAt } = seasonalServerWindow(2026);
		// Local Friday 00:00 at UTC+14 and local Monday 23:59:59 at UTC-12.
		expect(Date.UTC(2026, 10, 27) - 14 * 3_600_000).toBe(opensAt.getTime());
		expect(Date.UTC(2026, 10, 30, 23, 59, 59) + 12 * 3_600_000).toBe(
			closesAt.getTime() - 1000
		);
	});
});

describe("seasonalPromoForLocalDate", () => {
	// Local midday dates, so the runner's time zone never moves the day.
	const at = (year: number, month: number, day: number) =>
		seasonalPromoForLocalDate(new Date(year, month - 1, day, 12));

	it("shows Black Friday Friday to Sunday and Cyber Monday on Monday", () => {
		expect(at(2026, 11, 26)).toBeNull();
		expect(at(2026, 11, 27)?.code).toBe("BF30");
		expect(at(2026, 11, 28)?.code).toBe("BF30");
		expect(at(2026, 11, 29)?.code).toBe("BF30");
		expect(at(2026, 11, 30)?.code).toBe("CM30");
		expect(at(2026, 12, 1)).toBeNull();
	});

	it("follows the year into December", () => {
		expect(at(2030, 12, 1)?.code).toBe("BF30");
		expect(at(2030, 12, 2)?.code).toBe("CM30");
		expect(at(2030, 12, 3)).toBeNull();
	});

	it("is null on an invalid date", () => {
		expect(seasonalPromoForLocalDate(new Date(Number.NaN))).toBeNull();
	});
});

describe("offers and licence price", () => {
	it("BF30 and CM30 have the LAUNCH30 shape", () => {
		for (const offer of Object.values(SEASONAL_PROMO_OFFERS)) {
			expect(offer.discountBasisPoints).toBe(
				LAUNCH_PROMO_OFFER.discountBasisPoints
			);
			expect(offer.duration).toBe(LAUNCH_PROMO_OFFER.duration);
			expect(offer.interval).toBe(LAUNCH_PROMO_OFFER.interval);
		}
		expect(SEASONAL_PROMO_OFFERS["black-friday"].code).toBe("BF30");
		expect(SEASONAL_PROMO_OFFERS["cyber-monday"].code).toBe("CM30");
	});

	it("ties list price, seasonal price and the fixed discount together", () => {
		expect(SEASONAL_LIFETIME_PRICE_CENTS).toBe(
			Math.round(
				LIFETIME_LAUNCH_PRICE_USD *
					100 *
					(1 - SEASONAL_LIFETIME_DISCOUNT_BASIS_POINTS / 10_000)
			)
		);
		expect(
			SEASONAL_LIFETIME_PRICE_CENTS + SEASONAL_LIFETIME_DISCOUNT_CENTS
		).toBe(LIFETIME_LIST_PRICE_USD * 100);
		// Today's figures. A change of the launch or list price fails here, so
		// the Polar discount is re-provisioned before the site sells at it.
		expect(SEASONAL_LIFETIME_PRICE_USD).toBe(90.3);
		expect(SEASONAL_LIFETIME_DISCOUNT_CENTS).toBe(10_970);
		expect(SEASONAL_LIFETIME_PRICE_USD).toBeLessThan(LIFETIME_LAUNCH_PRICE_USD);
	});
});

describe("seasonalPromoDismissKey", () => {
	it("is its own key per deal and year, never the LAUNCH30 key", () => {
		const bf = SEASONAL_PROMO_OFFERS["black-friday"];
		const cm = SEASONAL_PROMO_OFFERS["cyber-monday"];
		const keys = new Set([
			seasonalPromoDismissKey(bf, 2026),
			seasonalPromoDismissKey(bf, 2027),
			seasonalPromoDismissKey(cm, 2026),
			"ryu:launch-promo-dismissed",
		]);
		expect(keys.size).toBe(4);
	});
});

describe("seasonalCodeWindows (equal to Update Night's, to the second)", () => {
	it("pins the 2026 Polar windows of BF30 and CM30", () => {
		const { blackFriday, cyberMonday } = seasonalCodeWindows(2026);
		expect(blackFriday.offer.code).toBe("BF30");
		expect(blackFriday.startsAt.toISOString()).toBe("2026-11-26T10:00:00.000Z");
		expect(blackFriday.endsAt.toISOString()).toBe("2026-11-30T12:00:00.000Z");
		expect(cyberMonday.offer.code).toBe("CM30");
		expect(cyberMonday.startsAt.toISOString()).toBe("2026-11-29T10:00:00.000Z");
		expect(cyberMonday.endsAt.toISOString()).toBe("2026-12-01T12:00:00.000Z");
	});

	it("moves into December with the calendar", () => {
		const { cyberMonday } = seasonalCodeWindows(2030);
		expect(cyberMonday.startsAt.toISOString()).toBe("2030-12-01T10:00:00.000Z");
		expect(cyberMonday.endsAt.toISOString()).toBe("2030-12-03T12:00:00.000Z");
	});

	it("together cover exactly the server window", () => {
		for (const year of [2026, 2027, 2028, 2029, 2030]) {
			const codes = seasonalCodeWindows(year);
			const server = seasonalServerWindow(year);
			expect(codes.blackFriday.startsAt.getTime()).toBe(
				server.opensAt.getTime()
			);
			expect(codes.cyberMonday.endsAt.getTime()).toBe(
				server.closesAt.getTime()
			);
		}
	});
});

describe("runningSeasonalCode", () => {
	const code = (iso: string) =>
		runningSeasonalCode(new Date(iso))?.offer.code ?? null;

	it("runs BF30 until Monday 00:00 UTC, then CM30, edges to the second", () => {
		expect(code("2026-11-26T09:59:59Z")).toBeNull();
		expect(code("2026-11-26T10:00:00Z")).toBe("BF30");
		expect(code("2026-11-29T23:59:59Z")).toBe("BF30");
		expect(code("2026-11-30T00:00:00Z")).toBe("CM30");
		expect(code("2026-12-01T11:59:59Z")).toBe("CM30");
		expect(code("2026-12-01T12:00:00Z")).toBeNull();
	});

	it("always lies inside the running code's own Polar window", () => {
		for (let hour = 0; hour < 24 * 7; hour += 1) {
			const now = new Date(Date.UTC(2026, 10, 25, hour, 30));
			const running = runningSeasonalCode(now);
			if (running) {
				expect(now.getTime()).toBeGreaterThanOrEqual(
					running.startsAt.getTime()
				);
				expect(now.getTime()).toBeLessThan(running.endsAt.getTime());
			}
		}
	});

	it("is null outside the season and on an invalid clock", () => {
		expect(code("2026-07-01T12:00:00Z")).toBeNull();
		expect(runningSeasonalCode(new Date(Number.NaN))).toBeNull();
	});
});
