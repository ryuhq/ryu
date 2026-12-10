import {
	Alert02Icon,
	BrainIcon,
	Clock01Icon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button";
import { Marker, MarkerContent, MarkerIcon } from "@ryu/ui/components/marker";
import { formatDateTime, useTimezoneRevision } from "@ryu/ui/lib/timezone.ts";
import { memo, type ReactNode } from "react";
import {
	type EventNoteActions,
	type EventNotesHostValue,
	useEventNotesHost,
} from "../event-notes-host-context.tsx";
import type { EventNoteModel } from "./event-note-logic.ts";
import { MemoryNote } from "./memory-note.tsx";
import { RoutineCard } from "./routine-card.tsx";
import { requestOpenConversation } from "./session-card-tool-logic.ts";

/** A day and a clock time in the user's display zone and language. */
const RAN_AT: Intl.DateTimeFormatOptions = {
	dateStyle: "medium",
	timeStyle: "short",
};

/** One quiet transcript line for an event with nothing to act on. `detail`
 *  is the agent's own text, shown as written under the line. */
function QuietNote({
	children,
	detail,
	icon,
	kind,
}: {
	children: ReactNode;
	detail?: string | null;
	icon: typeof BrainIcon;
	kind: string;
}) {
	return (
		<div
			className="flex flex-col gap-1"
			data-kind={kind}
			data-testid="event-note"
		>
			<Marker spacing="activity">
				<MarkerIcon>
					<HugeiconsIcon icon={icon} />
				</MarkerIcon>
				<MarkerContent>{children}</MarkerContent>
			</Marker>
			{detail ? (
				<p
					className="wrap-break-word line-clamp-3 whitespace-pre-wrap ps-6 text-muted-foreground text-xs"
					data-ryu-i18n="off"
					data-testid="event-note-detail"
					dir="auto"
				>
					{detail}
				</p>
			) : null}
		</div>
	);
}

/**
 * Which routine ran, when, and how it ended. The time is the one Core stamped
 * on the finished call, so a reopened chat shows the same time. "Open chat"
 * opens the chat the routine posts to, when it has one.
 */
function RoutineRunLine({
	model,
}: {
	model: Extract<EventNoteModel, { kind: "routine-run" }>;
}) {
	const tl = useLiteralMessages();
	useTimezoneRevision();
	const name = model.routine?.name ?? null;
	const conversationId = model.routine?.conversationId ?? null;
	let label: string;
	if (model.ok) {
		label = name ? tl("Ran routine {name}", { name }) : tl("Ran a routine");
	} else {
		label = name
			? tl("Routine {name} failed", { name })
			: tl("A routine failed");
	}
	return (
		<div
			className="flex flex-col gap-1"
			data-kind="routine-run"
			data-state={model.ok ? "ran" : "failed"}
			data-testid="event-note"
		>
			<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
				<Marker
					className="w-auto min-w-0 flex-1"
					spacing="activity"
					tone={model.ok ? "default" : "destructive"}
				>
					<MarkerIcon>
						<HugeiconsIcon icon={model.ok ? Tick02Icon : Alert02Icon} />
					</MarkerIcon>
					<MarkerContent>
						<span data-testid="routine-run-label" dir="auto">
							{label}
						</span>
						{model.ranAt === null ? null : (
							<span
								className="ms-2 text-muted-foreground text-xs"
								data-testid="routine-run-time"
							>
								{formatDateTime(model.ranAt, RAN_AT)}
							</span>
						)}
					</MarkerContent>
				</Marker>
				{conversationId ? (
					<Button
						onClick={() =>
							requestOpenConversation({
								conversationId,
								title: name ?? undefined,
							})
						}
						size="xs"
						variant="outline"
					>
						Open chat
					</Button>
				) : null}
			</div>
			{model.error ? (
				<p
					className="wrap-break-word ps-6 text-status-destructive text-xs"
					data-ryu-i18n="off"
					data-testid="routine-run-error"
					dir="auto"
				>
					{model.error}
				</p>
			) : null}
		</div>
	);
}

function NoteBody({
	actions,
	model,
}: {
	actions: EventNoteActions | null;
	model: EventNoteModel;
}) {
	switch (model.kind) {
		case "memory-saved":
			return <MemoryNote actions={actions} id={model.id} text={model.text} />;
		case "memory-forgotten":
			return (
				<QuietNote icon={BrainIcon} kind="memory-forgotten">
					Forgot a memory
				</QuietNote>
			);
		case "working-memory":
			return (
				<QuietNote detail={model.text} icon={BrainIcon} kind="working-memory">
					Updated working memory
				</QuietNote>
			);
		case "routine":
			return (
				<RoutineCard
					actions={actions}
					change={model.change}
					key={model.routine.id}
					routine={model.routine}
				/>
			);
		case "routine-deleted":
			return (
				<QuietNote icon={Clock01Icon} kind="routine-deleted">
					Deleted a routine
				</QuietNote>
			);
		default:
			return <RoutineRunLine model={model} />;
	}
}

function HostedNote({
	model,
	useActions,
}: {
	model: EventNoteModel;
	useActions: EventNotesHostValue["useActions"];
}) {
	const actions = useActions();
	return <NoteBody actions={actions} model={model} />;
}

/**
 * A memory or routine event in the transcript: a saved memory, a created or
 * changed routine, a routine run, or a quiet line for an event with nothing to
 * act on. Built from the finished tool call (see `eventNoteModel`). With the
 * desktop host mounted the notes show live state and their buttons act;
 * without one they show what the call recorded.
 */
export const EventNote = memo(function EventNote({
	model,
}: {
	model: EventNoteModel;
}) {
	const host = useEventNotesHost();
	return host ? (
		<HostedNote model={model} useActions={host.useActions} />
	) : (
		<NoteBody actions={null} model={model} />
	);
});
