import { Button } from "@ryu/ui/components/button";
import { type RefObject, useEffect, useId, useRef } from "react";

/** The part of a key press the row reads; a button's own event fits it. */
interface EscapeKeyEvent {
	key: string;
	stopPropagation: () => void;
}

/**
 * One row that asks before an action that cannot be undone: the question,
 * Cancel, and the button that goes on. The memory note's Forget and the
 * routine card's Run now both ask with it, so the two cards confirm the same
 * way.
 *
 * The keyboard lands on Cancel when the row appears, so a second Enter or
 * Space after the first click cancels instead of confirming. Escape cancels
 * from either button. When the row goes away the keyboard returns to
 * `returnFocusTo`, the button that asked, if it is back on screen and enabled.
 *
 * The button that goes on takes a click of its own only. The row can appear
 * right under the pointer, in the place of the button that asked, and the
 * second click of a double click would then answer the question it opened.
 * The browser counts the clicks of such a run in `detail`, so a click that is
 * not the first of its run is dropped.
 *
 * The question is already translated and can hold a name from the node, so
 * the page translator leaves it alone (`data-ryu-i18n="off"`).
 */
export function InlineConfirm({
	confirmLabel,
	destructive = false,
	onCancel,
	onConfirm,
	question,
	returnFocusTo,
}: {
	/** English label of the button that goes on; the button translates it. */
	confirmLabel: string;
	/** Whether going on deletes something. */
	destructive?: boolean;
	onCancel: () => void;
	onConfirm: () => void;
	/** The whole question, already translated and filled in. */
	question: string;
	returnFocusTo?: RefObject<HTMLButtonElement | null>;
}) {
	const questionId = useId();
	const cancelButton = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		cancelButton.current?.focus();
		return () => {
			// By now the card has drawn its own buttons again.
			returnFocusTo?.current?.focus();
		};
	}, [returnFocusTo]);

	const cancelOnEscape = (event: EscapeKeyEvent) => {
		if (event.key === "Escape") {
			// The chat's own Escape handling must not also fire.
			event.stopPropagation();
			onCancel();
		}
	};

	return (
		<div
			className="flex flex-wrap items-center gap-x-2 gap-y-1.5 ps-7"
			data-testid="inline-confirm"
		>
			<p
				className="wrap-break-word min-w-0 flex-1 text-muted-foreground text-xs"
				data-ryu-i18n="off"
				data-testid="inline-confirm-question"
				id={questionId}
			>
				{question}
			</p>
			<div className="ms-auto flex shrink-0 items-center gap-1.5">
				<Button
					aria-describedby={questionId}
					onClick={onCancel}
					onKeyDown={cancelOnEscape}
					ref={cancelButton}
					size="xs"
					variant="outline"
				>
					Cancel
				</Button>
				<Button
					aria-describedby={questionId}
					onClick={(event) => {
						// 0 is the keyboard, 1 a single click, 2 and up a click run.
						if (event.detail <= 1) {
							onConfirm();
						}
					}}
					onKeyDown={cancelOnEscape}
					size="xs"
					variant={destructive ? "destructive" : "default"}
				>
					{confirmLabel}
				</Button>
			</div>
		</div>
	);
}
