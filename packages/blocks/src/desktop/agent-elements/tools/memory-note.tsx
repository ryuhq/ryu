import { BrainIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button";
import { cn } from "@ryu/ui/lib/utils";
import { useEffect, useRef, useState } from "react";
import type { EventNoteActions } from "../event-notes-host-context.tsx";
import {
	CARD_CLASS,
	errorMessage,
	InlineError,
} from "./consent-cards-shared.tsx";
import { InlineConfirm } from "./inline-confirm.tsx";

/** Where the note is: the memory exists, the user is asked to confirm, the
 *  delete is on its way, or the memory is gone. */
type MemoryNoteState = "saved" | "confirming" | "forgetting" | "forgotten";

/**
 * "Saved to memory" with the remembered text. With a host and an id the note
 * reads the memory from Core: it then shows the text Core has now and offers
 * Open and Forget, and a reopened chat says "This memory was forgotten." once
 * the memory is gone. The buttons wait for that read, because the id comes
 * from the stored tool call: Forget must delete exactly the text on screen.
 *
 * Forget asks a second time: Core deletes the row and keeps no copy, so there
 * is nothing to undo afterwards. It asks in the row the routine card's Run now
 * asks with.
 */
export function MemoryNote({
	actions,
	id,
	text,
}: {
	actions: EventNoteActions | null;
	id: string | null;
	text: string;
}) {
	const tl = useLiteralMessages();
	const [state, setState] = useState<MemoryNoteState>("saved");
	const [error, setError] = useState<string | null>(null);
	// The text Core has under this id, once it confirmed the memory exists.
	const [confirmed, setConfirmed] = useState<string | null>(null);
	const forgetButton = useRef<HTMLButtonElement>(null);
	const nodeKey = actions?.nodeKey ?? null;

	// `nodeKey` stands for the node the actions talk to. The actions object
	// itself can be new on every host render, so it is not a dependency.
	useEffect(() => {
		if (!(actions && id)) {
			return;
		}
		let stale = false;
		setConfirmed(null);
		actions
			.loadMemory(id)
			.then((live) => {
				if (stale) {
					return;
				}
				if (live === null) {
					setState("forgotten");
				} else {
					setConfirmed(live);
				}
			})
			// Not being able to ask is not "forgotten": the note stays as saved,
			// with no buttons.
			.catch(() => undefined);
		return () => {
			stale = true;
		};
	}, [id, nodeKey]);

	const forget = async () => {
		if (!(actions && id)) {
			return;
		}
		setState("forgetting");
		setError(null);
		try {
			await actions.forgetMemory(id);
			setState("forgotten");
		} catch (failure) {
			setState("saved");
			setError(errorMessage(failure, tl("Couldn't forget this memory.")));
		}
	};

	const forgotten = state === "forgotten";
	return (
		<div
			className={cn(CARD_CLASS, "flex flex-col gap-1.5 px-3 py-2.5")}
			data-kind="memory-saved"
			data-state={state}
			data-testid="event-note"
		>
			<div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
				<span
					aria-hidden="true"
					className="flex size-5 shrink-0 items-center justify-center text-muted-foreground"
				>
					<HugeiconsIcon className="size-4" icon={BrainIcon} />
				</span>
				<p
					className={cn(
						"min-w-0 flex-1 font-medium",
						forgotten && "text-muted-foreground"
					)}
				>
					{forgotten ? "This memory was forgotten." : "Saved to memory"}
				</p>
				{confirmed !== null && (state === "saved" || state === "forgetting") ? (
					<div className="ms-auto flex shrink-0 items-center gap-1.5">
						<Button
							aria-label={tl("Open memories")}
							disabled={state === "forgetting"}
							onClick={() => actions?.openMemories()}
							size="xs"
							variant="outline"
						>
							Open
						</Button>
						<Button
							disabled={state === "forgetting"}
							onClick={() => {
								setError(null);
								setState("confirming");
							}}
							ref={forgetButton}
							size="xs"
							variant="outline"
						>
							Forget
						</Button>
					</div>
				) : null}
			</div>
			<p
				className={cn(
					"wrap-break-word whitespace-pre-wrap ps-7",
					forgotten ? "text-muted-foreground" : "text-foreground"
				)}
				data-ryu-i18n="off"
				data-testid="memory-note-text"
				dir="auto"
			>
				{confirmed ?? text}
			</p>
			{state === "confirming" ? (
				<InlineConfirm
					confirmLabel="Forget"
					destructive
					onCancel={() => setState("saved")}
					onConfirm={forget}
					question={tl("Forget this memory? This can't be undone.")}
					returnFocusTo={forgetButton}
				/>
			) : null}
			{error ? (
				<div className="ps-7">
					<InlineError message={error} />
				</div>
			) : null}
		</div>
	);
}
