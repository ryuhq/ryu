// apps/desktop/src/components/routines/use-routine-editor.tsx
//
// The ONE routine editor, as a hook: every place that creates or edits a
// routine (the Routines page, its calendar, the agent editor's Triggers tab,
// the agent's Activity calendar and the sidebar chat row menu) opens this same
// dialog and saves through the same `POST/PUT /heartbeat/jobs` call.
//
// The approval switch is sent verbatim (default off, as every earlier create
// form had it), and a persistent chat is only ever the one the user chose or
// started from: the editor never picks a chat on its own.
//
// The dialog never shows one agent and saves for another: the Agent picker's
// value is always the draft's agent. A seeded agent the picker does not offer
// is not taken; the picker then starts empty and Create stays disabled until
// the user picks (lib/routines/editor-seed.ts).
//
// The draft lives in the dialog's own component, so typing renders the dialog
// and not the page or sidebar that hosts it.

import { useLiteralMessages } from "@ryu/i18n/react";
import { toast } from "@ryu/ui/components/sileo.tsx";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { RoutineEditor } from "@/src/components/agents/AgentRoutinesPanel-editor.tsx";
import {
	defaultDraft,
	draftFromJob,
	type RoutineDraft,
	scheduleValueMissing,
	toSchedule,
	toTarget,
} from "@/src/components/agents/AgentRoutinesPanel-model.ts";
import { useChatHistoryContext } from "@/src/contexts/ChatHistoryContext.tsx";
import { useActiveNode } from "@/src/hooks/useActiveNode.ts";
import {
	createJob,
	type JobInput,
	type JobUpdateInput,
	type ScheduledJob,
	updateJob,
} from "@/src/lib/api/schedules.ts";
import {
	agentOptionsFor,
	type RoutineAgentOption,
	type RoutineEditorSeed,
	seedAgentId,
	seedConversationId,
} from "@/src/lib/routines/editor-seed.ts";

export type { RoutineEditorSeed } from "@/src/lib/routines/editor-seed.ts";

export interface RoutineEditorOptions {
	/** The name of an agent `agents` lacks, for a routine that runs it. */
	agentName?: (agentId: string) => string | undefined;
	/** Show the Agent picker with these agents (outside an agent's editor). */
	agents?: readonly RoutineAgentOption[];
	/** Save through the caller's list so it updates in place. */
	create?: (input: JobInput) => Promise<unknown>;
	disabled?: boolean;
	/** The agent a routine runs when there is no picker. */
	fixedAgentId?: string;
	onSaved?: () => void;
	update?: (id: string, input: JobUpdateInput) => Promise<unknown>;
}

export interface RoutineEditorController {
	editor: ReactNode;
	openEdit: (job: ScheduledJob) => void;
	openNew: (seed?: RoutineEditorSeed) => void;
}

/** One opening of the dialog; `serial` gives each opening a fresh draft. */
type EditorRequest =
	| { job: ScheduledJob; kind: "edit"; serial: number }
	| { kind: "new"; seed: RoutineEditorSeed; serial: number };

export function useRoutineEditor(
	options: RoutineEditorOptions
): RoutineEditorController {
	const [request, setRequest] = useState<EditorRequest | null>(null);
	const serial = useRef(0);

	const openNew = useCallback((seed: RoutineEditorSeed = {}) => {
		serial.current += 1;
		setRequest({ kind: "new", seed, serial: serial.current });
	}, []);

	const openEdit = useCallback((job: ScheduledJob) => {
		serial.current += 1;
		setRequest({ job, kind: "edit", serial: serial.current });
	}, []);

	const close = useCallback(() => setRequest(null), []);

	const editor = request ? (
		<RoutineEditorSession
			{...options}
			key={request.serial}
			onClose={close}
			request={request}
		/>
	) : null;

	return { editor, openEdit, openNew };
}

function RoutineEditorSession({
	agentName,
	agents,
	create,
	disabled = false,
	fixedAgentId,
	onClose,
	onSaved,
	request,
	update,
}: RoutineEditorOptions & {
	onClose: () => void;
	request: EditorRequest;
}) {
	const tl = useLiteralMessages();
	const activeNode = useActiveNode();
	const { conversations } = useChatHistoryContext();
	const [draft, setDraft] = useState<RoutineDraft>(() => {
		if (request.kind === "edit") {
			return draftFromJob(request.job);
		}
		const agentId = seedAgentId(request.seed, { agents, fixedAgentId });
		const next = defaultDraft(agentId);
		const conversationId = seedConversationId(
			request.seed,
			agentId,
			conversations
		);
		if (conversationId) {
			next.destination = "existing";
			next.conversationId = conversationId;
		}
		return next;
	});
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	const agentConversations = useMemo(
		() =>
			conversations
				.filter((conversation) => conversation.agentId === draft.agentId)
				.sort((a, b) => b.updatedAt - a.updatedAt),
		[conversations, draft.agentId]
	);
	// The picker always offers the draft's agent, so it shows what a save sends.
	const agentOptions = useMemo(
		() =>
			agents && !fixedAgentId
				? agentOptionsFor(agents, draft.agentId, agentName)
				: undefined,
		[agentName, agents, draft.agentId, fixedAgentId]
	);

	const change = useCallback((patch: Partial<RoutineDraft>) => {
		setDraft((current) => {
			const next = { ...current, ...patch };
			// A chat belongs to one agent: switching agents drops the choice.
			if (patch.agentId !== undefined && patch.agentId !== current.agentId) {
				next.conversationId = "";
			}
			return next;
		});
	}, []);

	const close = () => {
		if (!saving) {
			onClose();
		}
	};

	const save = async () => {
		if (!draft.agentId) {
			setError(tl("Pick an agent to schedule."));
			return;
		}
		if (!draft.name.trim()) {
			setError(tl("Give this routine a name."));
			return;
		}
		if (scheduleValueMissing(draft)) {
			setError(tl("Enter a cron expression or interval."));
			return;
		}
		if (!draft.prompt.trim()) {
			setError(tl("Add instructions for the agent to run."));
			return;
		}
		if (draft.destination === "existing" && !draft.conversationId) {
			setError(tl("Select a persistent chat."));
			return;
		}
		const target = {
			url: activeNode.url,
			token: activeNode.token ?? null,
			userJwt: activeNode.userJwt ?? null,
		};
		const input = {
			name: draft.name.trim(),
			schedule: toSchedule(draft),
			target: toTarget(draft),
			enabled: draft.enabled,
			requireApproval: draft.requireApproval,
		};
		setSaving(true);
		setError(null);
		try {
			if (request.kind === "edit") {
				await (update
					? update(request.job.id, input)
					: updateJob(target, request.job.id, input, tl));
				toast.success(tl("Routine saved"));
			} else {
				await (create ? create(input) : createJob(target, input, tl));
				toast.success(tl("Routine added"));
			}
			onClose();
			onSaved?.();
		} catch (cause) {
			setError(
				cause instanceof Error
					? cause.message
					: tl("Routine could not be saved.")
			);
		} finally {
			setSaving(false);
		}
	};

	return (
		<RoutineEditor
			agents={agentOptions}
			conversations={agentConversations}
			disabled={disabled}
			draft={draft}
			error={error}
			mode={
				request.kind === "edit"
					? { job: request.job, kind: "edit" }
					: { kind: "new" }
			}
			onChange={change}
			onClose={close}
			onSave={() => {
				save().catch(() => undefined);
			}}
			saving={saving}
		/>
	);
}
