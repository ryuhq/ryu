import { Alert02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button";
import { Textarea } from "@ryu/ui/components/textarea";
import { formatDateTime } from "@ryu/ui/lib/timezone.ts";
import { cn } from "@ryu/ui/lib/utils";
import { useEffect, useId, useRef, useState } from "react";
import { Markdown } from "../markdown.tsx";
import { CARD_CLASS } from "../tools/consent-cards-shared.tsx";
import { MESSAGE_TOOLTIP_OPTIONS } from "../user-message-time-options.ts";
import {
	CONFIRM_MAX_NOTE,
	type ConfirmButton,
	type ConfirmCardData,
	type ConfirmCardState,
	type ConfirmOutcome,
} from "./confirm-card-model.ts";

/** A second press counts only this long after the first, so a double click
 *  cannot confirm a delete or a payment. */
export const CONFIRM_ARM_DELAY_MS = 500;
/** An armed button goes back to normal after this long without a second press. */
export const CONFIRM_ARM_WINDOW_MS = 5000;

/** A preview longer than this starts folded, with a Show all button. */
const PREVIEW_FOLD_CHARS = 600;
const PREVIEW_FOLD_LINES = 10;

const BUTTON_VARIANT = {
	danger: "destructive",
	ghost: "ghost",
	primary: "default",
	secondary: "outline",
} as const;

// Text the agent wrote: it may hold an address or a link with no space to
// break on, and must wrap inside the card at any width.
const AGENT_TEXT = "min-w-0 [overflow-wrap:anywhere]";

function isLongPreview(preview: string): boolean {
	return (
		preview.length > PREVIEW_FOLD_CHARS ||
		preview.split("\n").length > PREVIEW_FOLD_LINES
	);
}

/** Core's own default buttons arrive in English; everything else is text the
 *  agent wrote in the user's language and is shown as written. */
function buttonLabel(button: ConfirmButton, tl: LiteralMessage): string {
	if (button.id === "confirm" && button.label === "Confirm") {
		return tl("Confirm");
	}
	if (button.id === "cancel" && button.label === "Cancel") {
		return tl("Cancel");
	}
	return button.label;
}

function ConfirmFields({ card }: { card: ConfirmCardData }) {
	if (card.fields.length === 0) {
		return null;
	}
	return (
		<dl className="flex flex-col gap-1 px-3 pb-3 text-xs" data-ryu-i18n="off">
			{card.fields.map((field, index) => (
				<div className="flex gap-3" key={index}>
					<dt
						className={cn(AGENT_TEXT, "w-20 shrink-0 text-muted-foreground")}
						dir="auto"
					>
						{field.label}
					</dt>
					<dd className={cn(AGENT_TEXT, "flex-1")} dir="auto">
						{field.value}
					</dd>
				</div>
			))}
		</dl>
	);
}

function ConfirmPreview({ preview }: { preview: string }) {
	const tl = useLiteralMessages();
	const long = isLongPreview(preview);
	const [expanded, setExpanded] = useState(false);
	return (
		<div className="flex flex-col items-start gap-1 px-3 pb-3">
			<div
				className={cn(
					"w-full overflow-hidden rounded-lg border border-border bg-background/60 px-3 py-2",
					long && !expanded && "max-h-40"
				)}
				data-folded={long && !expanded ? "true" : "false"}
				data-ryu-i18n="off"
				data-testid="confirm-preview"
				dir="auto"
			>
				<Markdown content={preview} />
			</div>
			{long ? (
				<Button
					aria-expanded={expanded}
					onClick={() => setExpanded((current) => !current)}
					size="xs"
					variant="ghost-muted"
				>
					{expanded ? tl("Show less") : tl("Show all")}
				</Button>
			) : null}
		</div>
	);
}

function outcomeTime(outcome: ConfirmOutcome): string | null {
	if (!outcome.answeredAt) {
		return null;
	}
	const date = new Date(outcome.answeredAt);
	return Number.isNaN(date.getTime())
		? null
		: formatDateTime(date, MESSAGE_TOOLTIP_OPTIONS);
}

/** The frozen footer: what the user did with the card, and when. */
function ConfirmRecord({ state }: { state: ConfirmCardState }) {
	const tl = useLiteralMessages();
	const outcome = state.kind === "answered" ? state.outcome : null;
	const time = outcome ? outcomeTime(outcome) : null;
	let summary = <span className="text-muted-foreground">{tl("Not answered")}</span>;
	if (outcome?.label) {
		summary = (
			<>
				<span className="text-muted-foreground">{tl("Your answer")}</span>
				<span
					className={cn(
						AGENT_TEXT,
						"rounded-md border border-border bg-background px-1.5 py-0.5 font-medium"
					)}
					data-ryu-i18n="off"
					data-testid="confirm-chosen"
					dir="auto"
				>
					{outcome.label}
				</span>
			</>
		);
	} else if (outcome) {
		summary = <span className="text-muted-foreground">{tl("Answered")}</span>;
	}
	return (
		<div
			className="flex flex-col gap-1 border-border border-t px-3 py-2 text-xs"
			data-testid="confirm-record"
		>
			<p className="flex flex-wrap items-center gap-x-2 gap-y-1">
				{summary}
				{time && outcome?.answeredAt ? (
					<time className="text-muted-foreground" dateTime={outcome.answeredAt}>
						{time}
					</time>
				) : null}
			</p>
			{outcome?.note ? (
				<p className="flex flex-wrap gap-x-2 gap-y-1">
					<span className="shrink-0 text-muted-foreground">
						{tl("Your note")}
					</span>
					<span className={AGENT_TEXT} data-ryu-i18n="off" dir="auto">
						{outcome.note}
					</span>
				</p>
			) : null}
		</div>
	);
}

/** The open footer: the agent's buttons, the two-press guard and the note box. */
function ConfirmActions({
	card,
	onPress,
}: {
	card: ConfirmCardData;
	onPress?: (button: ConfirmButton, note: string) => void;
}) {
	const tl = useLiteralMessages();
	const noteId = useId();
	const [armed, setArmed] = useState<{ at: number; id: string } | null>(null);
	const [noteFor, setNoteFor] = useState<ConfirmButton | null>(null);
	const [note, setNote] = useState("");
	const sent = useRef(false);

	useEffect(() => {
		if (!armed) {
			return;
		}
		const timer = setTimeout(() => setArmed(null), CONFIRM_ARM_WINDOW_MS);
		return () => clearTimeout(timer);
	}, [armed]);

	const send = (button: ConfirmButton, text: string) => {
		// One answer per card, even if two clicks land before the card closes.
		if (sent.current || !onPress) {
			return;
		}
		sent.current = true;
		onPress(button, text);
	};

	const press = (button: ConfirmButton) => {
		if (button.confirm) {
			if (!armed || armed.id !== button.id) {
				setArmed({ at: Date.now(), id: button.id });
				return;
			}
			if (Date.now() - armed.at < CONFIRM_ARM_DELAY_MS) {
				return;
			}
		}
		setArmed(null);
		if (button.note) {
			setNoteFor(button);
			return;
		}
		send(button, "");
	};

	if (noteFor) {
		return (
			<div className="flex flex-col gap-2 border-border border-t px-3 py-2">
				<label className="text-muted-foreground text-xs" htmlFor={noteId}>
					{tl("What should change?")}
				</label>
				<Textarea
					dir="auto"
					id={noteId}
					maxLength={CONFIRM_MAX_NOTE}
					onChange={(event) => setNote(event.target.value)}
					size="dense"
					value={note}
				/>
				<div className="flex flex-wrap items-center justify-end gap-2">
					<Button onClick={() => setNoteFor(null)} size="sm" variant="ghost">
						{tl("Back")}
					</Button>
					<Button
						disabled={note.trim().length === 0}
						onClick={() => send(noteFor, note)}
						size="sm"
					>
						{tl("Send to agent")}
					</Button>
				</div>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-2 border-border border-t px-3 py-2">
			<output className="text-muted-foreground text-xs">
				{armed ? tl("Click again to confirm") : tl("Waiting for your decision")}
			</output>
			<div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
				{card.buttons.map((button) => {
					const label = buttonLabel(button, tl);
					return (
						<Button
							aria-pressed={button.confirm ? armed?.id === button.id : undefined}
							className="max-w-full"
							data-armed={armed?.id === button.id ? "true" : undefined}
							data-button-id={button.id}
							disabled={!onPress}
							key={button.id}
							onClick={() => press(button)}
							size="sm"
							variant={BUTTON_VARIANT[button.style]}
						>
							<span className="min-w-0 truncate" data-ryu-i18n="off" dir="auto">
								{label}
							</span>
						</Button>
					);
				})}
			</div>
		</div>
	);
}

/**
 * The confirm card: what the agent is about to do (title, facts, preview) and
 * the buttons it offered. While it waits the buttons are live; afterwards the
 * card stays in the transcript as the record of what the user chose.
 */
export function ConfirmCard({
	card,
	onPress,
	state,
}: {
	card: ConfirmCardData;
	/** Deliver the pressed button. Without it the card is read-only. */
	onPress?: (button: ConfirmButton, note: string) => void;
	state: ConfirmCardState;
}) {
	const waiting = state.kind === "waiting";
	const deferred = state.kind === "waiting" && state.deferred;
	return (
		<section
			aria-label={card.title}
			className={cn(
				CARD_CLASS,
				"w-full max-w-2xl overflow-hidden",
				card.danger && "border-destructive/50"
			)}
			data-danger={card.danger ? "true" : "false"}
			data-deferred={deferred ? "true" : "false"}
			data-state={state.kind}
			data-testid="confirm-card"
		>
			<div className="flex items-start gap-2 px-3 pt-3 pb-2">
				{card.danger ? (
					<span
						aria-hidden="true"
						className="mt-0.5 flex size-5 shrink-0 items-center justify-center text-status-destructive"
					>
						<HugeiconsIcon className="size-4" icon={Alert02Icon} />
					</span>
				) : null}
				<div className="min-w-0 flex-1" data-ryu-i18n="off">
					<p className={cn(AGENT_TEXT, "font-medium")} dir="auto">
						{card.title}
					</p>
					{card.description ? (
						<p
							className={cn(AGENT_TEXT, "mt-0.5 text-muted-foreground text-xs")}
							dir="auto"
						>
							{card.description}
						</p>
					) : null}
				</div>
			</div>
			<ConfirmFields card={card} />
			{card.preview ? <ConfirmPreview preview={card.preview} /> : null}
			{waiting ? (
				<ConfirmActions card={card} onPress={onPress} />
			) : (
				<ConfirmRecord state={state} />
			)}
		</section>
	);
}
