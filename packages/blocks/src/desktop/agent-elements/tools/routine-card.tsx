import { Clock01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Badge } from "@ryu/ui/components/badge";
import { Button } from "@ryu/ui/components/button";
import { formatDateTime, useTimezoneRevision } from "@ryu/ui/lib/timezone.ts";
import { cn } from "@ryu/ui/lib/utils";
import { useEffect, useRef, useState } from "react";
import type {
	EventNoteActions,
	RoutineScheduleView,
} from "../event-notes-host-context.tsx";
import {
	CARD_CLASS,
	errorMessage,
	InlineError,
} from "./consent-cards-shared.tsx";
import {
	type RoutineSnapshot,
	storedScheduleText,
} from "./event-note-logic.ts";
import { InlineConfirm } from "./inline-confirm.tsx";

/** A day and a clock time in the user's display zone and language. */
const WHEN: Intl.DateTimeFormatOptions = {
	dateStyle: "medium",
	timeStyle: "short",
};

type RoutineCardBusy = "run" | "toggle" | null;

/** Direction embeddings, overrides and isolates: U+202A to U+202E and U+2066
 *  to U+2069. Joiners and direction marks, which some scripts need, stay. */
const DIRECTION_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/gu;

/**
 * The routine's name as the question spells it. On the card the name has an
 * element of its own, so a direction override inside it ends with that
 * element. In the question it shares a line with the card's own words, and an
 * override in the name would turn those words around, so the question leaves
 * the direction controls out.
 */
function nameInQuestion(name: string): string {
	return name.replace(DIRECTION_CONTROLS, "");
}

function cardState(deleted: boolean, enabled: boolean): string {
	if (deleted) {
		return "deleted";
	}
	return enabled ? "on" : "paused";
}

/**
 * A routine the agent created or changed: its name, its schedule in the
 * user's time zone, the next run, whether it is on, and the last run. With a
 * host the card reads the live routine from Core, so a reopened chat shows the
 * routine as it is now, and "This routine was deleted." once it is gone. The
 * buttons wait for that read, because the id comes from the stored tool call:
 * they must act on exactly the routine on screen.
 *
 * Run now asks first, in the row the memory note's Forget asks with. A run
 * can send, call tools and spend, and nothing takes it back, while a tool
 * result and not the person chose which routine this card shows. The question
 * names the routine by the name Core returned, never by the tool call's.
 * Pause and Resume do not ask: either one undoes the other.
 *
 * Without a host, or while Core cannot be asked, the card shows what the tool
 * call recorded and no buttons.
 */
export function RoutineCard({
	actions,
	change,
	routine,
}: {
	actions: EventNoteActions | null;
	change: "created" | "updated";
	routine: RoutineSnapshot;
}) {
	const tl = useLiteralMessages();
	// Times below are phrased in the display zone; a zone change repaints them.
	useTimezoneRevision();
	const [current, setCurrent] = useState<RoutineSnapshot>(routine);
	const [deleted, setDeleted] = useState(false);
	// Whether Core confirmed the routine under this id.
	const [confirmed, setConfirmed] = useState(false);
	const [busy, setBusy] = useState<RoutineCardBusy>(null);
	// Whether the card is asking "Run {name} now?" and waits for the answer.
	const [asking, setAsking] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const runButton = useRef<HTMLButtonElement>(null);
	// Set by a confirmed run: its question had the keyboard, and Run now is off
	// while the routine runs, so the keyboard has no place on the card.
	const focusRunWhenIdle = useRef(false);
	const nodeKey = actions?.nodeKey ?? null;

	useEffect(() => {
		if (busy !== null || !focusRunWhenIdle.current) {
			return;
		}
		focusRunWhenIdle.current = false;
		// Only when nothing else took the keyboard while the routine ran.
		if (document.activeElement === document.body) {
			runButton.current?.focus();
		}
	}, [busy]);

	// `nodeKey` stands for the node the actions talk to. The actions object
	// itself can be new on every host render, so it is not a dependency.
	useEffect(() => {
		if (!actions) {
			return;
		}
		let stale = false;
		setConfirmed(false);
		// A question about the routine read before is void.
		setAsking(false);
		actions
			.loadRoutine(routine.id)
			.then((live) => {
				if (stale) {
					return;
				}
				if (live) {
					setCurrent(live);
					setConfirmed(true);
				} else {
					setDeleted(true);
				}
			})
			// Not being able to ask is not "deleted": the card keeps the call's record.
			.catch(() => undefined);
		return () => {
			stale = true;
		};
	}, [routine.id, nodeKey]);

	const reload = async () => {
		try {
			const live = await actions?.loadRoutine(current.id);
			if (live) {
				setCurrent(live);
			} else if (live === null) {
				setDeleted(true);
			}
		} catch {
			// The card keeps the state it had.
		}
	};

	const toggle = async () => {
		if (!actions) {
			return;
		}
		const enable = !current.enabled;
		setBusy("toggle");
		setError(null);
		try {
			setCurrent(await actions.setRoutineEnabled(current.id, enable));
		} catch (failure) {
			setError(
				errorMessage(
					failure,
					enable
						? tl("Couldn't resume this routine.")
						: tl("Couldn't pause this routine.")
				)
			);
		} finally {
			setBusy(null);
		}
	};

	const run = async () => {
		if (!actions) {
			return;
		}
		setBusy("run");
		setError(null);
		try {
			await actions.runRoutine(current.id);
		} catch (failure) {
			setError(errorMessage(failure, tl("The routine failed to run.")));
		}
		// Either way Core recorded the run; show its time and result.
		await reload();
		setBusy(null);
	};

	const confirmRun = async () => {
		focusRunWhenIdle.current = true;
		setAsking(false);
		await run();
	};

	// The buttons and the question exist only for a routine Core confirmed.
	const live = actions && confirmed && !deleted ? actions : null;

	const view: RoutineScheduleView = actions
		? actions.describeRoutine(current)
		: {
				nextRunAt: null,
				scheduleLabel: storedScheduleText(current.schedule) ?? "",
			};
	const lastRun = current.lastRunAt
		? formatDateTime(current.lastRunAt, WHEN)
		: "";
	const lastRunFailed = current.lastOutcome === "failure";
	let title =
		change === "created" ? tl("Created routine") : tl("Updated routine");
	if (deleted) {
		title = tl("This routine was deleted.");
	}

	return (
		<div
			className={cn(CARD_CLASS, "flex flex-col gap-1.5 px-3 py-2.5")}
			data-kind="routine"
			data-state={cardState(deleted, current.enabled)}
			data-testid="event-note"
		>
			<div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
				<span
					aria-hidden="true"
					className="flex size-5 shrink-0 items-center justify-center text-muted-foreground"
				>
					<HugeiconsIcon className="size-4" icon={Clock01Icon} />
				</span>
				<p
					className={cn(
						"min-w-0 flex-1 font-medium",
						deleted && "text-muted-foreground"
					)}
				>
					{title}
				</p>
				{deleted ? null : (
					<Badge
						data-testid="routine-card-state"
						tone={current.enabled ? "success" : "muted"}
					>
						{current.enabled ? "On" : "Paused"}
					</Badge>
				)}
			</div>
			<div className="flex min-w-0 flex-col gap-0.5 ps-7">
				<p
					className={cn(
						"wrap-break-word font-medium",
						deleted && "text-muted-foreground"
					)}
					data-ryu-i18n="off"
					data-testid="routine-card-name"
					dir="auto"
				>
					{current.name}
				</p>
				{deleted ? null : (
					<ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
						{view.scheduleLabel ? (
							<li
								className="wrap-break-word min-w-0"
								data-testid="routine-card-schedule"
							>
								{view.scheduleLabel}
							</li>
						) : null}
						{current.enabled && view.nextRunAt !== null ? (
							<li data-testid="routine-card-next-run">
								{tl("Next run {time}", {
									time: formatDateTime(view.nextRunAt, WHEN),
								})}
							</li>
						) : null}
						{lastRun ? (
							<li
								className={cn(lastRunFailed && "text-status-destructive")}
								data-testid="routine-card-last-run"
							>
								{lastRunFailed
									? tl("Last run failed, {time}", { time: lastRun })
									: tl("Last run {time}", { time: lastRun })}
							</li>
						) : null}
					</ul>
				)}
			</div>
			{live && !asking ? (
				<div className="flex flex-wrap items-center justify-end gap-1.5 ps-7">
					{current.agentId ? (
						<Button
							aria-label={tl("Open routine {name}", { name: current.name })}
							disabled={busy !== null}
							onClick={() => live.openRoutine(current)}
							size="xs"
							variant="outline"
						>
							Open
						</Button>
					) : null}
					<Button
						disabled={busy !== null}
						onClick={toggle}
						size="xs"
						variant="outline"
					>
						{current.enabled ? "Pause" : "Resume"}
					</Button>
					<Button
						disabled={busy !== null}
						onClick={() => {
							setError(null);
							setAsking(true);
						}}
						ref={runButton}
						size="xs"
						variant="outline"
					>
						{busy === "run" ? "Running…" : "Run now"}
					</Button>
				</div>
			) : null}
			{live && asking ? (
				<InlineConfirm
					confirmLabel="Run now"
					onCancel={() => setAsking(false)}
					onConfirm={confirmRun}
					question={tl("Run {name} now? A run can't be undone.", {
						name: nameInQuestion(current.name),
					})}
					returnFocusTo={runButton}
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
