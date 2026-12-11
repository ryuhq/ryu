// apps/desktop/src/components/chat/RunTracePanel-format.ts
//
// Locale-aware span durations and token counts for the run trace under a
// reply. English keeps the compact "250ms" / "1.50s" / "1.5k" forms; other
// locales use their own decimal separators, units and compact notation.

import {
	activeLocale,
	isEnglishLocale,
	numberFormatter,
	translate as tl,
} from "@ryu/i18n/core";
import { formatDurationParts, formatDurationUnit } from "@ryu/i18n/format-intl";

const THOUSAND = 1000;
const SIXTY = 60;
const TEN_SECONDS_MS = 10_000;

/** A span's duration, or "in flight" while it is still open. */
export function formatDuration(
	ms: number | null,
	locale: string = activeLocale()
): string {
	if (ms === null) {
		return tl("in flight");
	}
	if (ms < THOUSAND) {
		return formatDurationUnit(
			Math.max(0, Math.round(ms)),
			"millisecond",
			0,
			locale
		);
	}
	return formatDurationUnit(
		ms / THOUSAND,
		"second",
		ms < TEN_SECONDS_MS ? 2 : 1,
		locale
	);
}

/** "842" / "1.5k" in English; the locale's compact notation elsewhere. */
export function formatTokens(
	count: number,
	locale: string = activeLocale()
): string {
	if (isEnglishLocale(locale)) {
		return count >= THOUSAND
			? `${(count / THOUSAND).toFixed(1)}k`
			: String(count);
	}
	return numberFormatter(
		locale,
		count >= THOUSAND
			? { maximumFractionDigits: 1, notation: "compact" }
			: { maximumFractionDigits: 0 }
	).format(count);
}

/**
 * How long a reply's run worked, in whole units: "8s", "1m 23s", "2h 5m".
 * Never below one second: "Worked for 0s" reads as a fault.
 */
export function formatWorkedDuration(
	ms: number,
	locale: string = activeLocale()
): string {
	const totalSeconds = Math.max(1, Math.round(ms / THOUSAND));
	if (totalSeconds < SIXTY) {
		return formatDurationParts([[totalSeconds, "second"]], locale);
	}
	const totalMinutes = Math.floor(totalSeconds / SIXTY);
	const seconds = totalSeconds % SIXTY;
	if (totalMinutes < SIXTY) {
		return formatDurationParts(
			seconds > 0
				? [
						[totalMinutes, "minute"],
						[seconds, "second"],
					]
				: [[totalMinutes, "minute"]],
			locale
		);
	}
	const hours = Math.floor(totalMinutes / SIXTY);
	const minutes = totalMinutes % SIXTY;
	return formatDurationParts(
		minutes > 0
			? [
					[hours, "hour"],
					[minutes, "minute"],
				]
			: [[hours, "hour"]],
		locale
	);
}
