"use client";

import {
	SEASONAL_LIFETIME_PRICE_USD,
	type SeasonalPromoOffer,
} from "@ryu/auth/lib/seasonal-promo";
import { useLiteralMessages, useOptionalI18n } from "@ryu/i18n/react";
import { pricingFormat } from "./data/standalone-pricing.ts";
import { DESKTOP_LICENSE_LAUNCH_USD } from "./pricing-comparison-plans.ts";

/**
 * The Desktop licence price in a comparison cell from Black Friday to Cyber
 * Monday: the seasonal price, then the launch price struck through. Rendered
 * only after mount (`useSeasonalPromo`), so the server keeps the launch price.
 */
export function SeasonalLicencePrice({
	season,
}: {
	season: SeasonalPromoOffer;
}) {
	const tl = useLiteralMessages();
	const format = pricingFormat(useOptionalI18n()?.locale);
	return (
		<span data-season={season.id} data-testid="seasonal-licence-price">
			{tl("{price} once", {
				price: format.usd(SEASONAL_LIFETIME_PRICE_USD, 2),
			})}{" "}
			<s className="text-muted-foreground">
				{format.price(DESKTOP_LICENSE_LAUNCH_USD)}
			</s>
		</span>
	);
}
