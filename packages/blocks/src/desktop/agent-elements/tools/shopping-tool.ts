import { activeLocale, numberFormatter } from "@ryu/i18n/core";
import { z } from "zod";
import { formatList } from "../locale-format.ts";

/**
 * Pure helpers for the built-in shopping shortlist card (`shopping.shortlist`).
 * Kept free of React so parsing, the link rules, the price text and the
 * remembered choice are unit-testable on their own.
 *
 * The card is the "find and hand off" step: the agent found the options, the
 * user compares them, opens the store's own page and pays there. Nothing here
 * buys, pays or opens a checkout.
 */

const AVAILABILITY = ["in_stock", "out_of_stock", "unknown"] as const;

export type ShortlistAvailability = (typeof AVAILABILITY)[number];

/** One option on the card. */
export interface ShortlistItem {
	availability: ShortlistAvailability;
	currency: string | null;
	/** Host name the link really goes to, shown next to the store's name. */
	host: string;
	name: string;
	note: string | null;
	/** Place on the card, starting at 1. The user and the agent both count from it. */
	position: number;
	price: string | null;
	rating: number | null;
	reviewCount: number | null;
	store: string;
	url: string;
}

export interface Shortlist {
	items: ShortlistItem[];
	/** Position (starting at 1) of the agent's pick, or null. */
	recommended: number | null;
	summary: string | null;
	title: string;
}

// Limits mirror Core's dispatch (`shopping_tool.rs`) so a shortlist Core
// rejects never renders a card, and one Core accepts always does. Core counts
// Unicode scalar values, not UTF-16 code units.
export const SHORTLIST_TITLE_MAX = 80;
export const SHORTLIST_SUMMARY_MAX = 400;
export const SHORTLIST_ITEMS_MAX = 6;
export const SHORTLIST_NAME_MAX = 120;
export const SHORTLIST_STORE_MAX = 60;
export const SHORTLIST_NOTE_MAX = 200;
export const SHORTLIST_URL_MAX = 2000;
export const SHORTLIST_REVIEW_COUNT_MAX = 100_000_000;

/** Last host name labels that never belong to a public shop (as in Core). */
const PRIVATE_SUFFIXES = new Set([
	"local",
	"localhost",
	"internal",
	"intranet",
	"lan",
	"home",
	"corp",
	"test",
	"invalid",
	"example",
	"onion",
]);

const PRICE_PATTERN = /^[0-9]{1,9}(\.[0-9]{1,3})?$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const IPV4_PATTERN = /^[0-9.]+$/;
const TRAILING_DOTS = /\.+$/;

/** Control characters plus the invisible and direction changing ones Core
 *  refuses: a product page could use them to disguise a store name. */
function isHiddenCodePoint(code: number): boolean {
	return (
		code < 0x20 ||
		(code >= 0x7f && code <= 0x9f) ||
		code === 0xad ||
		(code >= 0x20_0b && code <= 0x20_0f) ||
		(code >= 0x20_2a && code <= 0x20_2e) ||
		(code >= 0x20_60 && code <= 0x20_69) ||
		code === 0xfe_ff
	);
}

export function hasHiddenCharacter(value: string): boolean {
	for (const char of value) {
		if (isHiddenCodePoint(char.codePointAt(0) ?? 0)) {
			return true;
		}
	}
	return false;
}

/**
 * The host name of a link the card may offer, or null when the link breaks a
 * rule. The rules are Core's: https, a public host name (no IP address, no
 * local name), the default port and no sign-in details, because the user opens
 * the link and may type a card number on that page.
 */
export function storeHost(link: string): string | null {
	if (scalarLength(link) > SHORTLIST_URL_MAX) {
		return null;
	}
	let parsed: URL;
	try {
		parsed = new URL(link);
	} catch {
		return null;
	}
	if (
		parsed.protocol !== "https:" ||
		parsed.username !== "" ||
		parsed.password !== "" ||
		parsed.port !== ""
	) {
		return null;
	}
	const host = parsed.hostname.toLowerCase().replace(TRAILING_DOTS, "");
	if (host.startsWith("[") || IPV4_PATTERN.test(host)) {
		return null;
	}
	const labels = host.split(".");
	const last = labels.at(-1) ?? "";
	if (labels.length < 2 || labels.includes("") || PRIVATE_SUFFIXES.has(last)) {
		return null;
	}
	return host;
}

function scalarLength(value: string): number {
	return [...value].length;
}

function boundedText(max: number, min = 0) {
	return z
		.string()
		.trim()
		.refine((value) => scalarLength(value) >= min)
		.refine((value) => scalarLength(value) <= max)
		.refine((value) => !hasHiddenCharacter(value));
}

const itemInputSchema = z.object({
	// Blank counts as absent, as in Core, which trims before it compares.
	availability: z
		.string()
		.trim()
		.pipe(z.enum([...AVAILABILITY, ""]))
		.nullish(),
	currency: z.string().trim().nullish(),
	name: boundedText(SHORTLIST_NAME_MAX, 1),
	note: boundedText(SHORTLIST_NOTE_MAX).nullish(),
	price: z.string().trim().nullish(),
	rating: z.number().min(0).max(5).nullish(),
	review_count: z
		.number()
		.int()
		.min(0)
		.max(SHORTLIST_REVIEW_COUNT_MAX)
		.nullish(),
	store: boundedText(SHORTLIST_STORE_MAX, 1),
	url: z
		.string()
		.trim()
		.refine((value) => !hasHiddenCharacter(value)),
});

const shortlistInputSchema = z.object({
	items: z.array(itemInputSchema).min(1).max(SHORTLIST_ITEMS_MAX),
	recommended: z.number().int().min(1).nullish(),
	summary: boundedText(SHORTLIST_SUMMARY_MAX).nullish(),
	title: boundedText(SHORTLIST_TITLE_MAX, 1),
});

/** Whether a tool part is the shopping shortlist. Core surfaces the call
 *  either as a typed `tool-shopping.shortlist` part or as a `dynamic-tool`
 *  carrying the name. */
export function isShoppingShortlistPart(
	partType: string,
	toolName: string | undefined
): boolean {
	let name: string | undefined;
	if (partType === "dynamic-tool") {
		name = toolName;
	} else if (partType.startsWith("tool-")) {
		name = partType.slice(5);
	}
	return name === "shopping.shortlist";
}

function blankToNull(value: string | null | undefined): string | null {
	return value && value.length > 0 ? value : null;
}

function itemFromInput(
	input: z.output<typeof itemInputSchema>,
	position: number
): ShortlistItem | null {
	const host = storeHost(input.url);
	const price = blankToNull(input.price);
	const currency = blankToNull(input.currency);
	// Core accepts a price only together with its currency, both plain.
	const priced = price !== null && currency !== null;
	if (!host || (price === null) !== (currency === null)) {
		return null;
	}
	if (
		priced &&
		!(PRICE_PATTERN.test(price) && CURRENCY_PATTERN.test(currency))
	) {
		return null;
	}
	return {
		availability: input.availability || "unknown",
		currency,
		host,
		name: input.name,
		note: blankToNull(input.note),
		position,
		price,
		rating: input.rating ?? null,
		reviewCount: input.review_count ?? null,
		store: input.store,
		url: input.url,
	};
}

/** Parse a `shopping.shortlist` input. Null while it is still streaming or
 *  when it is malformed (Core rejects the same shapes). One bad option drops
 *  the whole card: a card never shows part of what the agent sent. */
export function shortlistFromInput(input: unknown): Shortlist | null {
	const parsed = shortlistInputSchema.safeParse(input);
	if (!parsed.success) {
		return null;
	}
	const items: ShortlistItem[] = [];
	for (const raw of parsed.data.items) {
		const item = itemFromInput(raw, items.length + 1);
		if (!item) {
			return null;
		}
		items.push(item);
	}
	const position = parsed.data.recommended ?? null;
	if (position !== null && position > items.length) {
		return null;
	}
	return {
		items,
		recommended: position,
		summary: blankToNull(parsed.data.summary),
		title: parsed.data.title,
	};
}

/**
 * The price as the reader's locale writes it, always with the currency code
 * ("SGD 349.90"): a bare "$" reads as a different currency in every country,
 * and this is a number the user compares before spending money.
 */
export function formatShortlistPrice(
	price: string,
	currency: string,
	locale: string = activeLocale()
): string {
	try {
		return numberFormatter(locale, {
			currency,
			currencyDisplay: "code",
			style: "currency",
		}).format(Number(price));
	} catch {
		return `${currency} ${price}`;
	}
}

/** What the user did with the card. Positions start at 1, as shown. */
export type ShortlistDecision =
	| { kind: "chosen"; positions: number[] }
	| { kind: "none" };

// The follow-up is sent as the USER's message, so it carries only fixed
// wording and the positions the user ticked. No product name, store name or
// link is repeated in it: that text came from a web page.
export function shortlistFollowUp(decision: ShortlistDecision): string {
	if (decision.kind === "none") {
		return "None of these options fit. Do not buy anything.";
	}
	const picked = formatList(
		decision.positions.map(String),
		"conjunction",
		"en"
	);
	return `I pick these positions from the shortlist: ${picked}. I will open the store and pay there myself. Do not buy anything for me.`;
}

/**
 * Remembers what the user chose on a shortlist card, keyed by the tool call, so
 * a reopened conversation shows the closed card instead of asking again.
 *
 * Stored on this device only, and only the positions. Storage failures
 * (private mode, quota, blocked site data) fall back to the in-memory state.
 */
const KEY_PREFIX = "ryu.shopping-shortlist:";

const decisionSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("none") }),
	z.object({
		kind: z.literal("chosen"),
		positions: z
			.array(z.number().int().min(1).max(SHORTLIST_ITEMS_MAX))
			.min(1)
			.max(SHORTLIST_ITEMS_MAX),
	}),
]);

export function readShortlistDecision(
	toolCallId: string | undefined
): ShortlistDecision | null {
	if (!toolCallId) {
		return null;
	}
	try {
		const raw = globalThis.localStorage?.getItem(KEY_PREFIX + toolCallId);
		if (!raw) {
			return null;
		}
		const parsed = decisionSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

export function writeShortlistDecision(
	toolCallId: string | undefined,
	decision: ShortlistDecision
): void {
	if (!toolCallId) {
		return;
	}
	try {
		globalThis.localStorage?.setItem(
			KEY_PREFIX + toolCallId,
			JSON.stringify(decision)
		);
	} catch {
		// Keep the in-memory state; the card still closes for this session.
	}
}
