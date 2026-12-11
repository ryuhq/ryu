"use client";

import { useLiteralMessages, useOptionalI18n } from "@ryu/i18n/react";
import { formatCount } from "@ryu/ui/lib/number-format.ts";
import { cn } from "@ryu/ui/lib/utils";
import { useState } from "react";
import {
	type ContextBand,
	type ContextBreakdownData,
	contextBands,
	contextPct,
	formatContextPct,
} from "./context-breakdown-model.ts";
import {
	ContextStackBar,
	ContextSwatch,
	formatCompactTokens,
	ROOM_KEY,
	RollingFigure,
} from "./context-meter-visual.tsx";
import type { ContextUsage } from "./context-usage.tsx";
import {
	isPositiveContextCount,
	nativeContextMax,
	nativeContextRemaining,
} from "./native-context-usage.mjs";
import type { NativeTokenOperand } from "./native-token-count.mjs";
import { PromptCacheSummary } from "./prompt-cache-summary.tsx";

export type {
	ContextBreakdownData,
	ContextBreakdownSegment,
} from "./context-breakdown-model.ts";

/**
 * The Context panel: what is actually filling the model's context window, by
 * category — the full-size counterpart to the composer's ring.
 *
 * The ring answers "how full"; this answers "with what". Core attributes the
 * prompt it assembled (skills, tool definitions, memory, conversation history…)
 * and reports the sum as `attributed`; the provider reports the true prompt-token
 * count. Those two numbers DISAGREE, always on the ACP plane and sometimes
 * elsewhere, because an agent subprocess builds part of its own prompt. Rather
 * than hide that, the panel draws the shortfall as an explicit "Unattributed"
 * band and labels the source — a bar that silently failed to reach the
 * composer's percentage would read as a bug.
 *
 * See `apps/core/src/sidecar/adapters/context_breakdown.rs` for the producer.
 */
function BandRow({
	band,
	hot,
	onHot,
	total,
}: {
	band: ContextBand;
	hot: string | null;
	onHot: (key: string | null) => void;
	total: NativeTokenOperand;
}) {
	const on = hot === band.key;
	return (
		// Each row is the legend for its piece of the bar: pointing at it lights
		// the piece and rolls the headline figure to its count.
		<div
			className={cn(
				"flex items-start gap-2.5 rounded-xl px-2.5 py-2 transition-colors duration-150",
				on ? "bg-foreground/6" : "bg-transparent"
			)}
			onPointerEnter={() => onHot(band.key)}
		>
			<ContextSwatch className={cn("mt-1", band.className)} />
			<div className="min-w-0 flex-1">
				<div className="truncate text-foreground text-xs">{band.label}</div>
				{band.detail ? (
					// Wraps rather than truncates: the detail is where the "why" lives
					// (what the unattributed band is, how many servers the tools came
					// from), and a clipped explanation is worse than a second line.
					<div className="text-muted-foreground text-xs">{band.detail}</div>
				) : null}
			</div>
			<div className="shrink-0 text-end">
				<div className="text-foreground text-xs tabular-nums">
					{formatCount(band.tokens)}
				</div>
				{isPositiveContextCount(total) ? (
					<div className="text-muted-foreground text-xs tabular-nums">
						{formatContextPct(contextPct(band.tokens, total))}
					</div>
				) : null}
			</div>
		</div>
	);
}
function SummaryRow({
	label,
	muted,
	value,
}: {
	label: string;
	muted?: boolean;
	value: string;
}) {
	return (
		<div className="flex items-center justify-between gap-6 text-xs">
			<span className="text-muted-foreground">{label}</span>
			<span
				className={cn(
					"tabular-nums",
					muted ? "text-muted-foreground" : "text-foreground"
				)}
			>
				{value}
			</span>
		</div>
	);
}
/** A finite count for drawing, or 0. */
function drawable(value: NativeTokenOperand): number {
	if (
		typeof value !== "number" &&
		typeof value !== "bigint" &&
		typeof value !== "string"
	) {
		return 0;
	}
	const n = Number(value);
	return Number.isFinite(n) ? n : 0;
}
/**
 * Full context breakdown for one conversation.
 *
 * `breakdown` is Core's attribution of the last turn it assembled; `usage` is
 * the live provider-reported usage the composer ring already shows. Either may
 * be absent: with no breakdown the panel explains that the next turn will
 * produce one (attribution is per-turn and process-local), and with no usage it
 * reports estimated tokens without a percentage rather than inventing a window.
 */
export function ContextBreakdownPanel({
	breakdown,
	className,
	usage,
}: {
	breakdown?: ContextBreakdownData | null;
	className?: string;
	usage?: ContextUsage | null;
}) {
	const tl = useLiteralMessages();
	// Remaining context tokens, not the price sense of the bare "Free".
	const freeLabel =
		useOptionalI18n()?.t("context.freeTokens", {}, "Free") ?? "Free";
	const [hot, setHot] = useState<string | null>(null);
	const windowSize = usage?.total || breakdown?.window || 0;
	const reported = usage?.used ?? 0;
	if (!breakdown) {
		return (
			<div
				className={cn(
					"flex h-full flex-col items-center justify-center gap-1 p-6 text-center",
					className
				)}
			>
				<p className="text-foreground text-sm">No context breakdown yet</p>
				<p className="max-w-xs text-muted-foreground text-xs">
					Attribution is computed per turn. Send a message in this chat to see
					what is filling the context window.
				</p>
			</div>
		);
	}
	const bands = contextBands(breakdown, reported, tl);
	const occupied = isPositiveContextCount(reported)
		? nativeContextMax(
				() => reported,
				() => breakdown.attributed
			)
		: breakdown.attributed;
	const free = nativeContextRemaining(
		() => windowSize,
		() => occupied
	);
	// Over-estimation: Core attributed MORE than the provider billed. Surfaced as
	// its own line so the numbers below the bar always add up on inspection.
	const overEstimate = nativeContextRemaining(
		() => breakdown.attributed,
		() => reported
	);
	const knownWindow = isPositiveContextCount(windowSize);
	const hotBand = bands.find((band) => band.key === hot);
	const figure =
		hot === ROOM_KEY
			? drawable(free)
			: hotBand
				? hotBand.tokens
				: drawable(occupied);
	const caption =
		hot === ROOM_KEY
			? freeLabel
			: hotBand
				? hotBand.label
				: knownWindow
					? tl("of {total}", {
							total: formatCompactTokens(drawable(windowSize)),
						})
					: tl("estimated");
	return (
		<div
			className={cn(
				"scroll-fade flex h-full flex-col gap-5 overflow-y-auto p-4",
				className
			)}
			onPointerLeave={() => setHot(null)}
		>
			<div className="flex flex-col">
				<div className="flex items-center justify-between gap-4">
					<h2 className="font-medium text-foreground text-sm tracking-[-0.01em]">
						Context window
					</h2>
					{knownWindow ? (
						<span className="text-muted-foreground text-xs tabular-nums">
							{formatContextPct(contextPct(occupied, windowSize))}
						</span>
					) : null}
				</div>
				<div className="mt-2.5 mb-4 flex items-baseline gap-1.5">
					<RollingFigure
						className="font-medium text-3xl text-foreground leading-8"
						text={formatCompactTokens(figure)}
						value={figure}
					/>
					<span className="truncate text-muted-foreground text-xs">
						{caption}
					</span>
				</div>
				<ContextStackBar
					hot={hot}
					onHot={setHot}
					room={knownWindow ? drawable(free) : undefined}
					segments={bands}
				/>
				<p className="mt-3 text-muted-foreground text-xs leading-relaxed">
					{breakdown.plane === "acp"
						? "Estimated. This agent builds part of its own prompt, so Core can only measure what it supplied."
						: "Estimated from the prompt Core assembled for the last turn."}
				</p>
			</div>

			<div className="-mx-2.5 flex flex-col gap-0.5">
				{bands.map((band) => (
					<BandRow
						band={band}
						hot={hot}
						key={band.key}
						onHot={setHot}
						total={windowSize || occupied}
					/>
				))}
			</div>

			<div className="flex flex-col gap-1.5 border-border border-t pt-3">
				{isPositiveContextCount(reported) ? (
					<SummaryRow
						label="Reported by provider"
						value={formatCount(reported) ?? "—"}
					/>
				) : null}
				<SummaryRow
					label="Attributed by Core"
					value={formatCount(breakdown.attributed) ?? "—"}
				/>
				{overEstimate > 0 ? (
					<SummaryRow
						label="Over-estimated"
						muted
						value={tl(
							"{count, plural, one {{countText} token} other {{countText} tokens}}",
							{
								count: overEstimate,
								countText: formatCount(overEstimate) ?? "—",
							}
						)}
					/>
				) : null}
				{breakdown.reserveOutput > 0 ? (
					<SummaryRow
						label="Reserved for reply"
						muted
						value={tl(
							"{count, plural, one {{countText} token} other {{countText} tokens}}",
							{
								count: breakdown.reserveOutput,
								countText: formatCount(breakdown.reserveOutput) ?? "—",
							}
						)}
					/>
				) : null}
				{isPositiveContextCount(windowSize) ? (
					<SummaryRow
						label={freeLabel}
						muted
						value={tl("{free} of {total}", {
							free: formatCount(free) ?? "—",
							total: formatCount(windowSize) ?? "—",
						})}
					/>
				) : null}
			</div>

			{usage ? (
				<PromptCacheSummary
					className="border-border border-t pt-3 text-xs"
					usage={usage}
				/>
			) : null}
		</div>
	);
}
