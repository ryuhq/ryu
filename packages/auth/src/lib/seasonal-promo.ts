import {
	LIFETIME_LAUNCH_PRICE_USD,
	LIFETIME_LIST_PRICE_USD,
} from "./plan-core.ts";

/*
 * Black Friday and Cyber Monday, every year, with no yearly edit.
 *
 * Client-safe on purpose: it imports only `plan-core.ts`, so the homepage
 * promo and the pricing cards can read the dates and the licence price.
 *
 * TWO DEALS.
 * - BF30 and CM30 are Polar codes of the LAUNCH30 shape: 30% off once, on
 *   monthly products only (Ryu Pro, Max and Teams monthly in Polar, a subset
 *   of `LAUNCH_PROMO_OFFER.planIds` that the economics guard checks). The
 *   production Polar organization is shared with Update Night, whose server
 *   created both codes WITH dates; a code is unique per organization, so Ryu
 *   uses the same two discounts. Their windows (`seasonalCodeWindows`) equal
 *   Update Night's to the second, because both servers move them each year
 *   (packages/api/src/lib/seasonal-code-sync.ts). Inside its window the
 *   running code (`runningSeasonalCode`) is applied by the server to eligible
 *   monthly checkouts, and it also works when typed.
 * - The Desktop licence costs SEASONAL_LIFETIME_PRICE_USD inside the server
 *   window. The server applies a codeless fixed discount by itself (setting
 *   POLAR_SEASONAL_LIFETIME_DISCOUNT_ID), because Polar takes one discount per
 *   checkout and a typed 30% code on the $200 list price would be dearer than
 *   the launch price.
 *
 * TWO CLOCKS.
 * - The server window (`isSeasonalServerWindowOpen`) is open while it is any
 *   day from Black Friday to Cyber Monday somewhere on earth: from Thursday
 *   10:00 UTC (Friday 00:00 at UTC+14) until Tuesday 12:00 UTC (the end of
 *   Monday at UTC-12). Only the server's own clock feeds it.
 * - A visitor sees the deal of their own local calendar day
 *   (`seasonalPromoForLocalDate`): Black Friday on Friday, Saturday and
 *   Sunday, Cyber Monday on Monday. Every local day of those four falls
 *   inside the server window, so the shown price is the charged price.
 */

/** Which of the two seasonal deals a day belongs to. */
export type SeasonalPromoId = "black-friday" | "cyber-monday";

export interface SeasonalPromoOffer {
	readonly code: string;
	readonly discountBasisPoints: number;
	readonly duration: "once";
	readonly id: SeasonalPromoId;
	readonly interval: "monthly";
}

/** The two typed codes. Same shape as LAUNCH30, scope from its plan list. */
export const SEASONAL_PROMO_OFFERS = {
	"black-friday": {
		code: "BF30",
		discountBasisPoints: 3000,
		duration: "once",
		id: "black-friday",
		interval: "monthly",
	},
	"cyber-monday": {
		code: "CM30",
		discountBasisPoints: 3000,
		duration: "once",
		id: "cyber-monday",
		interval: "monthly",
	},
} as const satisfies Record<SeasonalPromoId, SeasonalPromoOffer>;

/** Share taken off the launch price of the Desktop licence in the season. */
export const SEASONAL_LIFETIME_DISCOUNT_BASIS_POINTS = 3000;

/** Seasonal licence price in cents: 30% off the launch price, to the cent. */
export const SEASONAL_LIFETIME_PRICE_CENTS = Math.round(
	(LIFETIME_LAUNCH_PRICE_USD *
		100 *
		(10_000 - SEASONAL_LIFETIME_DISCOUNT_BASIS_POINTS)) /
		10_000
);

/** Seasonal licence price in USD (90.30 while the launch price is 129). */
export const SEASONAL_LIFETIME_PRICE_USD = SEASONAL_LIFETIME_PRICE_CENTS / 100;

/**
 * The fixed amount the codeless Polar discount takes off the LIST price, in
 * cents. Polar applies it to the $200 list product, not to the launch price.
 */
export const SEASONAL_LIFETIME_DISCOUNT_CENTS =
	Math.round(LIFETIME_LIST_PRICE_USD * 100) - SEASONAL_LIFETIME_PRICE_CENTS;

/** Server-set checkout metadata `discount` for a seasonal licence sale. */
export const SEASONAL_LIFETIME_METADATA_DISCOUNT = "BFCM30LIFETIME";

/** Name of the codeless licence discount in Polar (the provisioning key). */
export const SEASONAL_LIFETIME_DISCOUNT_NAME =
	"Black Friday and Cyber Monday licence price";

const DAY_MS = 86_400_000;
const NOVEMBER = 10;
const THURSDAY = 4;

/** A calendar day without a time zone (month is 0-based, like Date). */
export interface CalendarDay {
	readonly day: number;
	readonly month: number;
	readonly year: number;
}

const dayNumber = ({ day, month, year }: CalendarDay): number =>
	Math.floor(Date.UTC(year, month, day) / DAY_MS);

const calendarDayAt = (number: number): CalendarDay => {
	const date = new Date(number * DAY_MS);
	return {
		day: date.getUTCDate(),
		month: date.getUTCMonth(),
		year: date.getUTCFullYear(),
	};
};

/**
 * Black Friday (the day after the fourth Thursday of November) and Cyber
 * Monday (the Monday after it) for any year. Cyber Monday can fall in
 * December, as in 2030.
 */
export const seasonalDates = (
	year: number
): { blackFriday: CalendarDay; cyberMonday: CalendarDay } => {
	const firstOfNovember = new Date(Date.UTC(year, NOVEMBER, 1)).getUTCDay();
	const firstThursday = 1 + ((THURSDAY - firstOfNovember + 7) % 7);
	const blackFriday = dayNumber({
		day: firstThursday + 21 + 1,
		month: NOVEMBER,
		year,
	});
	return {
		blackFriday: calendarDayAt(blackFriday),
		cyberMonday: calendarDayAt(blackFriday + 3),
	};
};

/** Opening hour on the Thursday: Friday 00:00 at UTC+14 is 10:00 UTC. */
const WINDOW_OPENS_HOUR_UTC = 10;
/** Closing hour on the Tuesday: the end of Monday at UTC-12 is 12:00 UTC. */
const WINDOW_CLOSES_HOUR_UTC = 12;

/**
 * The server window of the given year: open from `opensAt` (inclusive) until
 * `closesAt` (exclusive).
 */
export const seasonalServerWindow = (
	year: number
): { closesAt: Date; opensAt: Date } => {
	const friday = dayNumber(seasonalDates(year).blackFriday);
	return {
		closesAt: new Date(
			(friday + 4) * DAY_MS + WINDOW_CLOSES_HOUR_UTC * 3_600_000
		),
		opensAt: new Date(
			(friday - 1) * DAY_MS + WINDOW_OPENS_HOUR_UTC * 3_600_000
		),
	};
};

/**
 * Whether the seasonal licence price applies at `now`. Server use only, with
 * the server's own clock: no client date may ever reach this.
 */
export const isSeasonalServerWindowOpen = (now: Date): boolean => {
	const time = now.getTime();
	if (!Number.isFinite(time)) {
		return false;
	}
	const { closesAt, opensAt } = seasonalServerWindow(now.getUTCFullYear());
	return time >= opensAt.getTime() && time < closesAt.getTime();
};

/**
 * The deal a visitor sees on their own local calendar day, or null outside
 * the four days. Black Friday covers Friday to Sunday, Cyber Monday Monday.
 */
export const seasonalPromoForLocalDate = (
	date: Date
): SeasonalPromoOffer | null => {
	if (!Number.isFinite(date.getTime())) {
		return null;
	}
	const year = date.getFullYear();
	const today = dayNumber({
		day: date.getDate(),
		month: date.getMonth(),
		year,
	});
	const friday = dayNumber(seasonalDates(year).blackFriday);
	const offset = today - friday;
	if (offset >= 0 && offset <= 2) {
		return SEASONAL_PROMO_OFFERS["black-friday"];
	}
	if (offset === 3) {
		return SEASONAL_PROMO_OFFERS["cyber-monday"];
	}
	return null;
};

/**
 * The "never show again" key of one deal in one year, so a dismissal of
 * LAUNCH30, of the other deal or of last year never hides this one.
 */
export const seasonalPromoDismissKey = (
	offer: SeasonalPromoOffer,
	year: number
): string => `ryu:seasonal-promo-dismissed:${offer.id}:${year}`;

/** A code's Polar window: redeemable from `startsAt` until `endsAt` (exclusive). */
export interface SeasonalCodeWindow {
	readonly endsAt: Date;
	readonly offer: SeasonalPromoOffer;
	readonly startsAt: Date;
}

const HOUR_MS = 3_600_000;

/**
 * The Polar windows of BF30 and CM30 in `year`, equal to the second to
 * Update Night's (the two servers write one shared discount each): BF30 from
 * Thursday 10:00 UTC (Friday 00:00 at UTC+14) to Monday 12:00 UTC (the end of
 * Sunday at UTC-12), CM30 from Sunday 10:00 UTC (Monday 00:00 at UTC+14) to
 * Tuesday 12:00 UTC (the end of Monday at UTC-12).
 */
export const seasonalCodeWindows = (
	year: number
): { blackFriday: SeasonalCodeWindow; cyberMonday: SeasonalCodeWindow } => {
	const friday = dayNumber(seasonalDates(year).blackFriday);
	const at = (day: number, hour: number) =>
		new Date(day * DAY_MS + hour * HOUR_MS);
	return {
		blackFriday: {
			endsAt: at(friday + 3, WINDOW_CLOSES_HOUR_UTC),
			offer: SEASONAL_PROMO_OFFERS["black-friday"],
			startsAt: at(friday - 1, WINDOW_OPENS_HOUR_UTC),
		},
		cyberMonday: {
			endsAt: at(friday + 4, WINDOW_CLOSES_HOUR_UTC),
			offer: SEASONAL_PROMO_OFFERS["cyber-monday"],
			startsAt: at(friday + 2, WINDOW_OPENS_HOUR_UTC),
		},
	};
};

/**
 * The code the server applies by itself at `now` (server clock), or null:
 * BF30 from its start until Monday 00:00 UTC, then CM30 until its end, as
 * Update Night does. The two Polar windows overlap from Sunday 10:00 UTC to
 * Monday 12:00 UTC; both codes give the same price, so a visitor whose local
 * day already shows the other code (Monday morning in Asia, say) pays the
 * same either way.
 */
export const runningSeasonalCode = (now: Date): SeasonalCodeWindow | null => {
	const time = now.getTime();
	if (!Number.isFinite(time)) {
		return null;
	}
	const { blackFriday, cyberMonday } = seasonalCodeWindows(
		now.getUTCFullYear()
	);
	const handover =
		(dayNumber(seasonalDates(now.getUTCFullYear()).blackFriday) + 3) * DAY_MS;
	if (time >= blackFriday.startsAt.getTime() && time < handover) {
		return blackFriday;
	}
	if (time >= handover && time < cyberMonday.endsAt.getTime()) {
		return cyberMonday;
	}
	return null;
};
