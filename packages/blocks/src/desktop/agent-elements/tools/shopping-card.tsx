import {
	LinkSquare02Icon,
	ShoppingCart01Icon,
	StarIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { Badge } from "@ryu/ui/components/badge";
import { Button } from "@ryu/ui/components/button";
import { Checkbox } from "@ryu/ui/components/checkbox";
import { useState } from "react";
import { formatCompactNumber, formatDecimal } from "../locale-format.ts";
import {
	CARD_CLASS,
	CardHeader,
	type ConsentFollowUp,
	DeliveryRetry,
	errorMessage,
} from "./consent-cards-shared.tsx";
import {
	formatShortlistPrice,
	readShortlistDecision,
	type Shortlist,
	type ShortlistDecision,
	type ShortlistItem,
	shortlistFollowUp,
	writeShortlistDecision,
} from "./shopping-tool.ts";

/** Sends the user's choice back to the agent as their next message. */
export type ShortlistFollowUp = ConsentFollowUp;

/** A choice whose message to the agent has not been delivered yet. */
interface PendingDelivery {
	decision: ShortlistDecision;
	error: string | null;
}

/**
 * The card's final choice and its delivery to the agent. The choice is
 * remembered only after the follow-up was handed to the chat; if that fails
 * the card keeps a retry, so the agent, which ended its turn to wait, always
 * hears the answer.
 */
function useShortlistDelivery(
	toolCallId: string | undefined,
	onFollowUp: ShortlistFollowUp | undefined
) {
	const [decision, setDecision] = useState<ShortlistDecision | null>(() =>
		readShortlistDecision(toolCallId)
	);
	const [pending, setPending] = useState<PendingDelivery | null>(null);
	const [delivering, setDelivering] = useState(false);

	const deliver = async (next: ShortlistDecision) => {
		if (!onFollowUp) {
			return;
		}
		setDelivering(true);
		setPending({ decision: next, error: null });
		try {
			await onFollowUp(shortlistFollowUp(next));
			setDecision(next);
			setPending(null);
			writeShortlistDecision(toolCallId, next);
		} catch (error) {
			setPending({
				decision: next,
				error: errorMessage(error, "Couldn't send your answer to the agent."),
			});
		} finally {
			setDelivering(false);
		}
	};

	const retry = () => (pending ? deliver(pending.decision) : null);

	return { decision, deliver, delivering, pending, retry };
}

function availabilityLabel(
	item: ShortlistItem,
	tl: LiteralMessage
): string | null {
	if (item.availability === "in_stock") {
		return tl("In stock");
	}
	if (item.availability === "out_of_stock") {
		return tl("Out of stock");
	}
	return null;
}

/** Stars and the review count, with one spoken sentence for both. */
function Rating({ item }: { item: ShortlistItem }) {
	const tl = useLiteralMessages();
	if (item.rating === null || item.rating <= 0) {
		return null;
	}
	const rating = formatDecimal(item.rating, 1);
	const count = item.reviewCount ?? 0;
	const reviews = count > 0 ? formatCompactNumber(count) : null;
	const label = reviews
		? tl(
				"{count, plural, one {Rated {rating} out of 5 from {ratingCount} review} other {Rated {rating} out of 5 from {ratingCount} reviews}}",
				{ count, rating, ratingCount: reviews }
			)
		: tl("Rated {rating} out of 5", { rating });
	return (
		<span
			className="inline-flex items-center gap-0.5 text-muted-foreground"
			title={label}
		>
			<HugeiconsIcon aria-hidden className="size-3.5" icon={StarIcon} />
			<span aria-hidden="true">
				{rating}
				{reviews ? ` (${reviews})` : null}
			</span>
			<span className="sr-only">{label}</span>
		</span>
	);
}

function OptionRow({
	checked,
	item,
	onToggle,
	recommended,
	selectable,
}: {
	checked: boolean;
	item: ShortlistItem;
	onToggle: (checked: boolean) => void;
	recommended: boolean;
	selectable: boolean;
}) {
	const tl = useLiteralMessages();
	const availability = availabilityLabel(item, tl);
	const soldOut = item.availability === "out_of_stock";
	return (
		<li
			className="flex items-start gap-2.5 px-3 py-2.5"
			data-checked={checked}
			data-testid="shortlist-option"
		>
			{selectable ? (
				<Checkbox
					aria-label={tl("Choose {name}", { name: item.name })}
					checked={checked}
					className="mt-0.5"
					onCheckedChange={(next) => onToggle(next === true)}
				/>
			) : null}
			<div className="min-w-0 flex-1">
				<p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
					<span className="break-words">{item.name}</span>
					{recommended ? (
						<Badge variant="secondary">{tl("Recommended")}</Badge>
					) : null}
				</p>
				<p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
					{item.price && item.currency ? (
						<span className="font-medium" data-testid="shortlist-price">
							{formatShortlistPrice(item.price, item.currency)}
						</span>
					) : (
						<span className="text-muted-foreground">
							{tl("See the price at the store")}
						</span>
					)}
					{availability ? (
						<span
							className={
								soldOut ? "text-status-destructive" : "text-muted-foreground"
							}
						>
							{availability}
						</span>
					) : null}
					<Rating item={item} />
				</p>
				<p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs">
					<span className="break-words">{item.store}</span>
					{/* The address the link really opens, never a name the page chose. */}
					<span className="break-all font-mono" data-testid="shortlist-host">
						{item.host}
					</span>
				</p>
				{item.note ? (
					<p className="mt-1 break-words text-muted-foreground text-xs">
						{item.note}
					</p>
				) : null}
			</div>
			<a
				aria-label={tl("Open store at {host}", { host: item.host })}
				className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-2 py-1 font-medium text-xs transition-colors hover:bg-muted/40"
				data-testid="shortlist-open-store"
				href={item.url}
				referrerPolicy="no-referrer"
				rel="noopener noreferrer"
				target="_blank"
			>
				{tl("Open store")}
				<HugeiconsIcon
					aria-hidden
					className="size-3.5"
					icon={LinkSquare02Icon}
				/>
			</a>
		</li>
	);
}

function closedNote(decision: ShortlistDecision, tl: LiteralMessage): string {
	if (decision.kind === "none") {
		return tl("You chose none of these. Nothing was bought.");
	}
	return tl(
		"{count, plural, one {You chose # option. Open the store to buy it there.} other {You chose # options. Open each store to buy there.}}",
		{ count: decision.positions.length }
	);
}

/**
 * The shortlist the agent found, as one comparison card. The user ticks what
 * they want, which goes back to the agent as their next message, and opens the
 * store's own page to pay there. The card has no buy or pay action: every link
 * is a plain link the user's own browser opens.
 */
export function ShortlistCard({
	onFollowUp,
	shortlist,
	toolCallId,
}: {
	/** Without it the card is read-only: the links still open. */
	onFollowUp?: ShortlistFollowUp;
	shortlist: Shortlist;
	/** Keys the remembered choice, so a reopened chat keeps the card closed. */
	toolCallId?: string;
}) {
	const tl = useLiteralMessages();
	const [ticked, setTicked] = useState<number[]>([]);
	const { decision, deliver, delivering, pending, retry } =
		useShortlistDelivery(toolCallId, onFollowUp);
	const outcome = decision ?? pending?.decision ?? null;
	const selectable = Boolean(onFollowUp) && outcome === null;
	const chosen = outcome?.kind === "chosen" ? outcome.positions : ticked;

	const toggle = (position: number, checked: boolean) =>
		setTicked((current) => {
			const rest = current.filter((entry) => entry !== position);
			return checked ? [...rest, position].sort((a, b) => a - b) : rest;
		});

	return (
		<section
			aria-label={shortlist.title}
			className={CARD_CLASS}
			data-state={outcome?.kind ?? "open"}
			data-testid="shopping-shortlist-card"
		>
			<CardHeader
				icon={
					<HugeiconsIcon
						aria-hidden
						className="size-4"
						icon={ShoppingCart01Icon}
					/>
				}
				reason={
					outcome
						? closedNote(outcome, tl)
						: tl("You open the store and pay there. Ryu buys nothing for you.")
				}
				title={shortlist.title}
			/>
			{shortlist.summary ? (
				<p className="break-words px-3 pb-2 text-xs">{shortlist.summary}</p>
			) : null}
			<ul className="divide-y divide-border border-border border-t">
				{shortlist.items.map((item) => (
					<OptionRow
						checked={chosen.includes(item.position)}
						item={item}
						key={item.position}
						onToggle={(checked) => toggle(item.position, checked)}
						recommended={shortlist.recommended === item.position}
						selectable={selectable}
					/>
				))}
			</ul>
			<div className="flex flex-wrap items-center justify-between gap-2 border-border border-t px-3 py-2">
				<p className="min-w-0 flex-1 text-muted-foreground text-xs">
					{tl(
						"Prices can change. The store shows the final price, shipping and taxes."
					)}
				</p>
				{selectable ? (
					<div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
						<Button
							disabled={delivering}
							onClick={() => deliver({ kind: "none" })}
							size="xs"
							variant="ghost"
						>
							{tl("None of these")}
						</Button>
						<Button
							disabled={delivering || ticked.length === 0}
							onClick={() => deliver({ kind: "chosen", positions: ticked })}
							size="xs"
						>
							{tl("Send my choice")}
						</Button>
					</div>
				) : null}
			</div>
			{pending?.error ? (
				<DeliveryRetry
					error={pending.error}
					onRetry={retry}
					sending={delivering}
				/>
			) : null}
		</section>
	);
}
