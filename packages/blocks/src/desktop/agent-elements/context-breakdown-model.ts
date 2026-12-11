import {
	type ContextCardGroup,
	type ContextLiteral,
	type ContextSegmentCounts,
	contextCardGroupLabel,
	contextCardGroupOf,
	contextSegmentDetail,
	contextSegmentLabel,
	englishContextLiteral,
} from "./context-breakdown-labels.ts";
import { formatPercentValue } from "./locale-format.ts";
import {
	isPositiveContextCount,
	nativeContextPct,
	nativeContextRemaining,
} from "./native-context-usage.mjs";
import type { NativeTokenOperand } from "./native-token-count.mjs";
/**
 * The pure half of the Context panel: the wire types Core sends, the fixed
 * category palette, and the band math. Kept free of React so the reconciliation
 * rules (what counts as unattributed, what a category is coloured) are
 * unit-testable on their own — the rendering half is `context-breakdown.tsx`.
 *
 * Producer: `apps/core/src/sidecar/adapters/context_breakdown.rs`.
 */
/** A category of context, as Core attributes it. Mirrors `ContextSegment`. */
export interface ContextBreakdownSegment {
	/** Numbers behind `detail`, for client-side plurals. */
	counts?: ContextSegmentCounts;
	/** English sub-label fallback ("24 tools across 5 servers"). */
	detail?: string;
	/** Stable id of the detail sentence (`tools`, `messages`, …). */
	detailKey?: string;
	/** Stable category id — the key into {@link SEGMENT_STYLES}. */
	kind: string;
	/** English label fallback. */
	label: string;
	/** Stable id of the label, mapped to translated copy. */
	labelKey?: string;
	tokens: number;
}
/** One turn's attribution. Mirrors `ContextBreakdown`. */
export interface ContextBreakdownData {
	/** Sum of `segments` — what Core could account for. */
	attributed: number;
	/** Which plane assembled the prompt. */
	plane: "acp" | "openai";
	/** Tokens held back for the reply; 0 when no app-level budget is set. */
	reserveOutput: number;
	segments: ContextBreakdownSegment[];
	/** Core's view of the window size; 0 when unknown. */
	window: number;
}
/**
 * Fixed hue per category. Colour follows the ENTITY, never its rank — "skills"
 * is the same hue whether it is the largest band or the smallest, so comparing
 * two conversations is possible at a glance.
 *
 * The eight hues are the validated categorical order (adjacent-pair CVD ΔE 9.1
 * light / 8.4 dark, normal-vision 19.6 / 19.3), stepped separately for the dark
 * surface rather than flipped. Three light-mode steps fall below 3:1 against
 * white, which obliges the relief rule — every band therefore also has a
 * labelled row below the bar, so identity is never carried by colour alone.
 *
 * Categories beyond the eight slots (persona, compaction summaries) render in
 * muted ink rather than a ninth invented hue; their rows still carry a text
 * label, which is what identifies them.
 */
/** Authored segment classes plus the existing mutable extension-key port. */
export interface ContextSegmentStyleRegistry {
	documents: string;
	images: string;
	instructions: string;
	memory: string;
	messages: string;
	recall: string;
	skills: string;
	tools: string;
	[kind: string]: string;
}
export const SEGMENT_STYLES: ContextSegmentStyleRegistry = {
	documents: "bg-[#4a3aa7] dark:bg-[#9085e9]",
	images: "bg-[#e34948] dark:bg-[#e66767]",
	instructions: "bg-[#008300] dark:bg-[#008300]",
	memory: "bg-[#eda100] dark:bg-[#c98500]",
	messages: "bg-[#2a78d6] dark:bg-[#3987e5]",
	recall: "bg-[#e87ba4] dark:bg-[#d55181]",
	skills: "bg-[#eb6834] dark:bg-[#d95926]",
	tools: "bg-[#1baf7a] dark:bg-[#199e70]",
};
/** Fallback fill for a category with no dedicated slot. */
export const OTHER_STYLE = "bg-muted-foreground";
/** The band for context Core could not attribute (agent-side prompt, tool results). */
export const UNATTRIBUTED_STYLE = "bg-muted-foreground/40";
export function segmentStyle(kind: string): string {
	return SEGMENT_STYLES[kind] ?? OTHER_STYLE;
}
/** One row of the bar: a fill class plus the tokens it represents. */
export interface ContextBand {
	className: string;
	detail?: string;
	key: string;
	label: string;
	tokens: number;
}
/**
 * Assemble the bands to draw, in bar order: attributed categories largest-first
 * (Core already sorts them), then the unattributed remainder.
 *
 * `reported` is the provider's prompt-token count when known. When it exceeds
 * what Core attributed, the difference is real context that Core cannot see —
 * shown, not swallowed. When it is SMALLER (Core over-estimates, e.g. its
 * `len / 3.5` heuristic on dense text), no negative band is produced; the panel
 * reports the delta numerically instead.
 *
 * `tl` translates the row copy from Core's stable keys; it defaults to English.
 */
export function contextBands(
	breakdown: ContextBreakdownData,
	reported?: NativeTokenOperand,
	tl: ContextLiteral = englishContextLiteral
): ContextBand[] {
	const bands: ContextBand[] = breakdown.segments.map((s) => ({
		className: segmentStyle(s.kind),
		detail: contextSegmentDetail(s, tl),
		key: s.kind,
		label: contextSegmentLabel(s, tl),
		tokens: s.tokens,
	}));
	const unattributed = nativeContextRemaining(
		() => reported ?? 0,
		() => breakdown.attributed
	);
	if (unattributed > 0) {
		bands.push({
			className: UNATTRIBUTED_STYLE,
			detail: tl("Agent-side prompt and tool results Core cannot measure"),
			key: "unattributed",
			label: tl("Unattributed"),
			tokens: unattributed,
		});
	}
	return bands;
}
/** One piece of the composer card's bar: a group of content and its tokens. */
export interface ContextKindPiece {
	className: string;
	key: string;
	label: string;
	tokens: number;
	/** Drawn share when it must differ from `tokens` (scaled to fit). */
	weight?: number;
}
/** How many groups the card names before the rest become "Other". */
export const CONTEXT_KIND_LIMIT = 5;
/** Key of the piece that holds everything the card does not name. */
export const CONTEXT_KIND_OTHER = "other";
/**
 * Each card group wears the hue of its main kind in the Context panel, so blue
 * is the conversation in both places.
 */
const GROUP_STYLE_KIND: Record<ContextCardGroup, string> = {
	chat: "messages",
	files: "documents",
	memory: "memory",
	skills: "skills",
	system: "instructions",
	tools: "tools",
};
/**
 * The least Core must have attributed for the card to draw by group. Below it
 * (an ACP agent builds most of its own prompt) the bar would be one grey
 * "Other" block, which says less than the turn's own usage does.
 */
const MIN_ATTRIBUTED_SHARE = 0.5;
/**
 * The composer card's pieces: what fills the window, in the few groups a reader
 * thinks in (chat, files, tools, system, memory, skills), the largest first.
 * The Context panel lists every row; the card is a glance, so rows are summed
 * into their group, and the groups past {@link CONTEXT_KIND_LIMIT}, the kinds
 * this build cannot place and whatever Core could not attribute all land in one
 * "Other" piece.
 *
 * `used` is the provider's count, the same number the card's headline shows, so
 * the bar always ends where the percentage says: a shortfall becomes "Other" and
 * an over-estimate scales the drawn widths down. Returns `null` when Core
 * attributed too little of it to be worth drawing.
 */
export function contextKindPieces(
	breakdown: ContextBreakdownData,
	used: number,
	tl: ContextLiteral = englishContextLiteral
): ContextKindPiece[] | null {
	if (!(used > 0) || breakdown.attributed < used * MIN_ATTRIBUTED_SHARE) {
		return null;
	}
	const byGroup = new Map<ContextCardGroup, number>();
	let other = 0;
	for (const segment of breakdown.segments) {
		if (!(segment.tokens > 0)) {
			continue;
		}
		const group = contextCardGroupOf(segment.kind);
		if (group === undefined) {
			other += segment.tokens;
			continue;
		}
		byGroup.set(group, (byGroup.get(group) ?? 0) + segment.tokens);
	}
	const ranked = [...byGroup].sort((a, b) => b[1] - a[1]);
	const pieces: ContextKindPiece[] = ranked
		.slice(0, CONTEXT_KIND_LIMIT)
		.map(([group, tokens]) => ({
			className: segmentStyle(GROUP_STYLE_KIND[group]),
			key: group,
			label: contextCardGroupLabel(group, tl),
			tokens,
		}));
	for (const [, tokens] of ranked.slice(CONTEXT_KIND_LIMIT)) {
		other += tokens;
	}
	const counted = pieces.reduce((sum, piece) => sum + piece.tokens, other);
	other += Math.max(0, used - counted);
	if (other > 0) {
		pieces.push({
			className: UNATTRIBUTED_STYLE,
			key: CONTEXT_KIND_OTHER,
			label: tl("Other"),
			tokens: other,
		});
	}
	const sum = pieces.reduce((total, piece) => total + piece.tokens, 0);
	if (sum > used) {
		const scale = used / sum;
		return pieces.map((piece) => ({ ...piece, weight: piece.tokens * scale }));
	}
	return pieces;
}
/** `tokens` as a percentage of `total`; 0 when the total is unknown. */
export function contextPct(
	tokens: NativeTokenOperand,
	total: NativeTokenOperand
): number {
	if (!isPositiveContextCount(total)) {
		return 0;
	}
	return nativeContextPct(tokens, total);
}
/** One-decimal percentage, with a floor label so a tiny band never reads "0.0%". */
export function formatContextPct(value: number): string {
	if (value > 0 && value < 0.1) {
		return `<${formatPercentValue(0.1, 1)}`;
	}
	return formatPercentValue(value, 1);
}
