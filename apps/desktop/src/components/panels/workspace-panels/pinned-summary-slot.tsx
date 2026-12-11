import { cn } from "@ryu/ui/lib/utils.ts";
import {
	type CSSProperties,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import panelStyles from "../WorkspacePanels.module.css";

/** Space between the pinned card and the first line of the transcript. */
const PINNED_SUMMARY_GAP_PX = 8;

interface PinnedSummarySlotStyle extends CSSProperties {
	"--ryu-pinned-summary-inset"?: string;
}

/**
 * The chat column with the Pinned summary card over its top edge.
 *
 * The card is aligned with the transcript column (the same max width and
 * gutters as the messages) and starts where the transcript starts, below the
 * title bar. It never pushes a side column into the layout: the chat keeps its
 * full width. Instead the slot publishes the card's measured height as
 * `--ryu-pinned-summary-inset`, which the chat adds to its top inset
 * (ChatPage.css), so the first message sits below the card rather than under it.
 */
export function PinnedSummarySlot({
	children,
	renderPinnedSummary,
}: {
	children: ReactNode;
	renderPinnedSummary?: (() => ReactNode) | null;
}) {
	const pinned = Boolean(renderPinnedSummary);
	const cardRef = useRef<HTMLDivElement>(null);
	const [cardHeight, setCardHeight] = useState(0);

	useEffect(() => {
		const card = cardRef.current;
		if (!(pinned && card)) {
			setCardHeight(0);
			return;
		}
		const observer = new ResizeObserver(() => {
			setCardHeight(card.offsetHeight);
		});
		observer.observe(card);
		setCardHeight(card.offsetHeight);
		return () => observer.disconnect();
	}, [pinned]);

	const inset =
		pinned && cardHeight > 0 ? cardHeight + PINNED_SUMMARY_GAP_PX : 0;

	return (
		<div
			className="relative min-h-0 flex-1 overflow-hidden"
			style={
				// SAFETY: satisfies validates React CSSProperties plus the inset variable slot; the cast only drops fresh-literal metadata.
				{
					"--ryu-pinned-summary-inset": `${inset}px`,
				} satisfies PinnedSummarySlotStyle as PinnedSummarySlotStyle
			}
		>
			{children}
			{pinned ? (
				<div
					className={cn(
						"pointer-events-none absolute inset-x-0 z-10",
						panelStyles.pinnedSummarySlot
					)}
				>
					<div
						className="mx-auto w-full max-w-[calc(var(--an-max-width,880px)_+_var(--spacing)*6)] px-3"
						ref={cardRef}
					>
						{renderPinnedSummary?.()}
					</div>
				</div>
			) : null}
		</div>
	);
}
