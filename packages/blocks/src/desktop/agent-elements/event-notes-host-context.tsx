import { createContext, useContext } from "react";
import type { RoutineSnapshot } from "./tools/event-note-logic.ts";

/** A routine's schedule in words, for the person reading the card. */
export interface RoutineScheduleView {
	/** Epoch milliseconds of the next firing. Null when the routine is paused
	 *  or the host cannot work the time out. */
	nextRunAt: number | null;
	/** The schedule in the user's language and time zone ("Daily at 5:00 PM"). */
	scheduleLabel: string;
}

/**
 * What a memory note or a routine card needs from the shell to show live
 * state and to act on a click. `packages/blocks` draws the notes; the desktop
 * owns the node target, the memory and scheduler routes and the tab system.
 *
 * Every call that changes something runs only from a user click. The agent
 * never reaches these.
 *
 * The ids come from a stored tool call, which is not a trusted source. So a
 * note offers its buttons only after Core confirmed the id, and it then shows
 * what Core has under that id. A click can never act on something other than
 * what the note shows.
 */
export interface EventNoteActions {
	/** The routine's schedule in words, worked out from the stored tool call
	 *  with no request, so the card is complete on its first paint. */
	describeRoutine(routine: RoutineSnapshot): RoutineScheduleView;
	/** Delete the memory. Core keeps no copy, so this cannot be undone. */
	forgetMemory(id: string): Promise<void>;
	/** The memory's text as Core has it now, or null when Core no longer has
	 *  it. Rejects when that cannot be read. */
	loadMemory(id: string): Promise<string | null>;
	/** The routine as Core has it now, or null when it was deleted. */
	loadRoutine(id: string): Promise<RoutineSnapshot | null>;
	/**
	 * Identity of the node these actions talk to. Notes reload when it
	 * changes, so a click never acts on another node's memory or routine.
	 */
	nodeKey: string;
	/** Open the place where the user manages their memories. */
	openMemories(): void;
	/** Open the place where the user manages this routine. */
	openRoutine(routine: RoutineSnapshot): void;
	/** Run the routine once, now. Rejects with Core's reason when the run
	 *  failed. */
	runRoutine(id: string): Promise<void>;
	/** Turn the routine on or off and resolve with Core's record of it. */
	setRoutineEnabled(id: string, enabled: boolean): Promise<RoutineSnapshot>;
}

export interface EventNotesHostValue {
	/**
	 * Hook that returns the actions for the surrounding chat. A hook, not a
	 * value, so the host can resolve per-tab state (the active node) where the
	 * note renders, while the provider itself mounts once at the app root.
	 * Must be the same function for the provider's whole lifetime.
	 */
	useActions: () => EventNoteActions;
}

const EventNotesHostContext = createContext<EventNotesHostValue | null>(null);

export { EventNotesHostContext };

/** Read the injected host, or `null` when none is mounted. Notes then show
 *  what the tool call recorded, with no buttons and no live state. */
export function useEventNotesHost(): EventNotesHostValue | null {
	return useContext(EventNotesHostContext);
}
