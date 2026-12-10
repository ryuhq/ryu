"use client";

import {
	type SeasonalPromoOffer,
	seasonalPromoForLocalDate,
} from "@ryu/auth/lib/seasonal-promo";
import { useEffect, useState } from "react";

const systemNow = () => new Date();

/**
 * The Black Friday or Cyber Monday deal of the visitor's local day, or null.
 *
 * Null on the server and on the first client render, then the real answer
 * after mount, so a price surface renders the off-season state first and
 * never mismatches on hydration. Display only: the licence checkout takes its
 * price from the server's own clock (`isSeasonalServerWindowOpen`).
 */
export function useSeasonalPromo(
	now: () => Date = systemNow
): SeasonalPromoOffer | null {
	const [offer, setOffer] = useState<SeasonalPromoOffer | null>(null);
	useEffect(() => {
		setOffer(seasonalPromoForLocalDate(now()));
	}, [now]);
	return offer;
}
