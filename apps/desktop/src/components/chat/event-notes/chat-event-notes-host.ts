import type {
	EventNoteActions,
	EventNotesHostValue,
} from "@ryu/blocks/desktop/agent-elements/event-notes-host-context.tsx";
import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { useContext, useMemo, useRef } from "react";
import { TabsContext } from "@/src/contexts/TabsContext.tsx";
import { useActiveNode } from "@/src/hooks/useActiveNode.ts";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import { ApiError } from "@/src/lib/api/client-api-error.ts";
import { deleteMemory, getMemory } from "@/src/lib/api/memory.ts";
import {
	fetchJobs,
	type JobUpdateInput,
	runJobNow,
	type ScheduledJob,
	updateJob,
} from "@/src/lib/api/schedules.ts";
import {
	describeRoutineSchedule,
	routineSnapshotFromJob,
} from "./routine-live.ts";

/**
 * Desktop side of the transcript's memory notes and routine cards. Every
 * action that changes something runs from the user's click on a note and goes
 * through the same Core routes as the Memory library and the Routines panel:
 * `/api/memory/:id` and `/heartbeat/jobs`.
 */

const NOT_FOUND = 404;

/** The Core calls behind the notes. Tests pass their own. */
export interface EventNoteApi {
	deleteMemory(target: ApiTarget, id: string): Promise<boolean>;
	fetchJobs(target: ApiTarget): Promise<ScheduledJob[]>;
	getMemory(target: ApiTarget, id: string): Promise<{ content: string }>;
	runJobNow(target: ApiTarget, id: string): Promise<string | null>;
	updateJob(
		target: ApiTarget,
		id: string,
		input: JobUpdateInput,
		tl: LiteralMessage
	): Promise<ScheduledJob>;
}

const CORE_API: EventNoteApi = {
	deleteMemory,
	fetchJobs,
	getMemory,
	runJobNow,
	updateJob,
};

/** Opens a route in the tab system (`TabsContext.openTab`). */
export type OpenEventNoteTab = (path: string) => void;

export interface EventNoteActionSources {
	api?: EventNoteApi;
	nodeKey: string;
	now?: () => number;
	/** Absent on a surface with no tabs; the Open buttons then do nothing. */
	openTab?: OpenEventNoteTab;
	target: ApiTarget;
	tl: LiteralMessage;
}

/**
 * The memory client puts the id into the request path as written. The id here
 * comes from a stored tool call, so it is encoded first: it then stays one
 * path segment whatever it contains, and can only ever name a memory.
 */
function memoryPathId(id: string): string {
	return encodeURIComponent(id);
}

/** The actions for one node. Pure apart from the calls in `api`. */
export function eventNoteActions({
	api = CORE_API,
	nodeKey,
	now = Date.now,
	openTab,
	target,
	tl,
}: EventNoteActionSources): EventNoteActions {
	return {
		describeRoutine: (routine) => describeRoutineSchedule(routine, now(), tl),

		async forgetMemory(id) {
			// "Nothing was removed" means the memory was already gone, which is
			// what the user asked for.
			await api.deleteMemory(target, memoryPathId(id));
		},

		async loadMemory(id) {
			try {
				const memory = await api.getMemory(target, memoryPathId(id));
				return memory.content;
			} catch (error) {
				if (error instanceof ApiError && error.status === NOT_FOUND) {
					return null;
				}
				throw error;
			}
		},

		async loadRoutine(id) {
			const jobs = await api.fetchJobs(target);
			const job = jobs.find((candidate) => candidate.id === id);
			return job ? routineSnapshotFromJob(job) : null;
		},

		nodeKey,

		openMemories() {
			// The Memory library has no route to one memory yet.
			openTab?.("/library/memory");
		},

		openRoutine(routine) {
			// Routines are managed in their agent's editor.
			if (routine.agentId) {
				openTab?.(`/agents/${encodeURIComponent(routine.agentId)}/edit`);
			}
		},

		async runRoutine(id) {
			// `runJobNow` rejects with Core's reason when the run failed.
			await api.runJobNow(target, id);
		},

		async setRoutineEnabled(id, enabled) {
			return routineSnapshotFromJob(
				await api.updateJob(target, id, { enabled }, tl)
			);
		},
	};
}

/** The actions for the chat the note renders in. */
export function useChatEventNoteActions(): EventNoteActions {
	const activeNode = useActiveNode();
	const tl = useLiteralMessages();
	// Read through a ref so a new translator each render keeps the actions stable.
	const tlRef = useRef(tl);
	tlRef.current = tl;
	const tabs = useContext(TabsContext);
	const openTab = tabs?.openTab;
	const { token, url, userJwt } = activeNode;
	// Bumps whenever the node or its credentials change (account switch, token
	// rotation), so notes reload in the scope their clicks will run in. A
	// counter rather than the credential itself keeps secrets out of the key.
	const scopeRef = useRef({ generation: 0, token, url, userJwt });
	const scope = scopeRef.current;
	if (scope.url !== url || scope.token !== token || scope.userJwt !== userJwt) {
		scopeRef.current = {
			generation: scope.generation + 1,
			token,
			url,
			userJwt,
		};
	}
	const nodeKey = `${url}#${scopeRef.current.generation}`;

	return useMemo<EventNoteActions>(
		() =>
			eventNoteActions({
				nodeKey,
				openTab: openTab
					? (path) => {
							openTab(path);
						}
					: undefined,
				target: { token: token ?? null, url, userJwt: userJwt ?? null },
				tl: (source, values) => tlRef.current(source, values),
			}),
		[nodeKey, openTab, token, url, userJwt]
	);
}

/** Constant host value: mounted once at the app root. */
export const chatEventNotesHost: EventNotesHostValue = {
	useActions: useChatEventNoteActions,
};
