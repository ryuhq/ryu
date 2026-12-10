// Standalone browser story for the transcript's event notes
// (`e2e/event-notes-story.spec.ts`): what a finished memory or routine tool
// call looks like in the chat.
//
// Nothing here is a mock of the UI. Each pane hands a stored tool part, in the
// shape Core writes it, to the REAL `ToolRenderer`, and the notes act through
// the REAL desktop host (`eventNoteActions`) over a small in-memory stand-in
// for the two Core clients (memory and scheduler). So the schedule sentence,
// the next run, the frozen states after a reload and every button are the
// app's own code.
//
// `?before=1` draws the same parts as the transcript drew them before this
// change (the generic tool row), for the before screenshots.
// `?theme=dark` paints the dark tokens from the first frame.
//
// HARNESS LIMIT: the memory and scheduler clients are an in-memory fake. The
// real clients are covered by their own tests, and the host over them by
// `chat-event-notes-host.test.ts`.

import {
	EventNotesHostContext,
	type EventNotesHostValue,
} from "@ryu/blocks/desktop/agent-elements/event-notes-host-context.tsx";
import { McpTool } from "@ryu/blocks/desktop/agent-elements/tools/mcp-tool.tsx";
import { OPEN_CONVERSATION_EVENT } from "@ryu/blocks/desktop/agent-elements/tools/session-card-tool-logic.ts";
import { ToolRenderer } from "@ryu/blocks/desktop/agent-elements/tools/tool-renderer.tsx";
import { formatMessage } from "@ryu/i18n/lite";
import { setTimezonePreference } from "@ryu/ui/lib/timezone.ts";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
	type EventNoteApi,
	eventNoteActions,
} from "../../src/components/chat/event-notes/chat-event-notes-host.ts";
import { ApiError } from "../../src/lib/api/client-api-error.ts";
import type { ScheduledJob } from "../../src/lib/api/schedules.ts";
import "../../src/index.css";

const BEFORE =
	new URLSearchParams(window.location.search).get("before") === "1";

/** Monday 16 November 2026, 08:00 in Singapore. Fixed, so "Next run" and the
 *  screenshots do not change from one day to the next. */
const NOW = Date.UTC(2026, 10, 16, 0, 0, 0);
const CALL_ENDED = Date.UTC(2026, 10, 15, 23, 58, 12);

// ---------------------------------------------------------------------------
// What Core holds. The story's buttons change it, as the real routes would.

const memories = new Map<string, string>([
	["mem_live", "Prefers metric units and short answers."],
	[
		"mem_long",
		"Works on the Lisbon team, reports to Marta, writes release notes every second Friday, wants every summary to start with the decision and then list open questions, and does not want marketing words in customer replies.",
	],
	["mem_rtl", "يفضّل المستخدم الردود القصيرة باللغة العربية مع أرقام واضحة."],
]);

function scheduledJob(
	fields: Partial<ScheduledJob> & { id: string }
): ScheduledJob {
	return {
		appId: null,
		createdAt: "2026-11-10T08:00:00Z",
		enabled: true,
		history: [],
		lastOutcome: null,
		lastRunAt: null,
		name: "Morning briefing",
		ownerApp: null,
		requireApproval: false,
		schedule: { expr: "0 9 * * *", kind: "cron", tz: "Europe/Lisbon" },
		system: false,
		target: {
			agentId: "ryu-assistant",
			conversationId: "conv-42",
			prompt: "Summarise my inbox.",
			type: "agent",
		},
		updatedAt: "2026-11-10T08:00:00Z",
		...fields,
	};
}

const jobs = new Map<string, ScheduledJob>(
	[
		scheduledJob({ id: "job_daily" }),
		scheduledJob({
			enabled: false,
			id: "job_paused",
			lastOutcome: "failure",
			lastRunAt: "2026-11-13T10:00:07Z",
			name: "Weekly pipeline review",
			schedule: { expr: "0 18 * * 5", kind: "cron", tz: "Asia/Singapore" },
		}),
		scheduledJob({
			id: "job_long",
			lastOutcome: "success",
			lastRunAt: "2026-11-15T22:15:00Z",
			name: "Check the support inbox, tag every refund request, draft a reply for each one and post the list to the finance channel",
			schedule: { expr: "*/15 9-17 * * 1-5", kind: "cron" },
		}),
		scheduledJob({
			id: "job_every",
			name: "Uptime check",
			schedule: { interval: "30m", kind: "every" },
		}),
		// The node's name for this routine is not the one its tool call stored.
		scheduledJob({
			id: "job_renamed",
			name: "Send the unpaid invoices to every customer",
		}),
	].map((job) => [job.id, job])
);

/** The job as Core's snake_case `ScheduledJob`, which the tool call stores. */
function wireJob(job: ScheduledJob) {
	return {
		enabled: job.enabled,
		id: job.id,
		last_outcome: job.lastOutcome,
		last_run_at: job.lastRunAt,
		name: job.name,
		schedule: job.schedule,
		target:
			job.target.type === "agent"
				? {
						agent_id: job.target.agentId,
						conversation_id: job.target.conversationId ?? null,
						prompt: job.target.prompt,
						type: "agent",
					}
				: { type: "workflow" },
	};
}

function required(id: string): ScheduledJob {
	const job = jobs.get(id);
	if (!job) {
		throw new Error(`story has no job ${id}`);
	}
	return job;
}

function coreApi(note: (line: string) => void): EventNoteApi {
	return {
		deleteMemory: (_target, id) => {
			note(`DELETE /api/memory/${id}`);
			return Promise.resolve(memories.delete(decodeURIComponent(id)));
		},
		fetchJobs: () => Promise.resolve([...jobs.values()]),
		getMemory: (_target, id) => {
			const content = memories.get(decodeURIComponent(id));
			return content === undefined
				? Promise.reject(new ApiError(`/api/memory/${id}`, 404))
				: Promise.resolve({ content });
		},
		runJobNow: (_target, id) => {
			note(`POST /heartbeat/jobs/${id}/run`);
			const job = required(id);
			jobs.set(id, {
				...job,
				lastOutcome: "success",
				lastRunAt: new Date(NOW).toISOString(),
			});
			return Promise.resolve("run_story");
		},
		updateJob: (_target, id, input) => {
			note(`PUT /heartbeat/jobs/${id} ${JSON.stringify(input)}`);
			const next = { ...required(id), ...input };
			jobs.set(id, next);
			return Promise.resolve(next);
		},
	};
}

// ---------------------------------------------------------------------------
// Stored tool parts, as Core writes them.

interface StoryPart {
	callProviderMetadata?: { ryu: { completedAt: number } };
	input: Record<string, unknown>;
	output: Record<string, unknown>;
	state: "output-available";
	toolCallId: string;
	toolName: string;
	type: "dynamic-tool";
}

function done(
	toolName: string,
	input: StoryPart["input"],
	output: StoryPart["output"]
): StoryPart {
	return {
		input,
		output,
		state: "output-available",
		toolCallId: `story-${toolName}-${JSON.stringify([input, output]).length}`,
		toolName,
		type: "dynamic-tool",
	};
}

function savedMemory(id: string | null, content: string): StoryPart {
	return done(
		"memory.store",
		{ content, scope: "user" },
		id ? { memory: { content, id, scope: "user" } } : { ok: true }
	);
}

const MEMORY_SAVED = savedMemory(
	"mem_live",
	"Prefers metric units and short answers."
);
const ROUTINE_CREATED = done(
	"routines.create",
	{ name: "Morning briefing" },
	{ ok: true, routine: wireJob(required("job_daily")) }
);

const PARTS: { id: string; label: string; part: StoryPart; rtl?: boolean }[] = [
	{ id: "memory-saved", label: "Saved memory", part: MEMORY_SAVED },
	{
		id: "memory-long",
		label: "Saved memory, long text",
		part: savedMemory("mem_long", memories.get("mem_long") ?? ""),
	},
	{
		id: "memory-rtl",
		label: "Saved memory, right to left",
		part: savedMemory("mem_rtl", memories.get("mem_rtl") ?? ""),
		rtl: true,
	},
	{
		id: "memory-gone",
		label: "Saved memory that was forgotten later (after a reload)",
		part: savedMemory("mem_gone", "Lives in Porto."),
	},
	{
		id: "memory-no-id",
		label: "Saved memory from a provider that returns no id",
		part: savedMemory(null, "Uses the staging workspace on Fridays."),
	},
	{
		id: "memory-forgotten",
		label: "Forgotten memory",
		part: done("memory.forget", { id: "mem_old" }, { removed: true }),
	},
	{
		id: "working-memory",
		label: "Working memory update",
		part: done(
			"working_memory.update_working_memory",
			{
				content:
					"Goal: ship the pricing page.\nDone: copy review.\nNext: screenshots for the launch post.",
			},
			{ ok: true }
		),
	},
	{ id: "routine-created", label: "Created routine", part: ROUTINE_CREATED },
	{
		id: "routine-paused",
		label: "Updated routine, paused, last run failed",
		part: done(
			"routines.update",
			{ enabled: false, job_id: "job_paused" },
			{ ok: true, routine: wireJob(required("job_paused")) }
		),
	},
	{
		id: "routine-long",
		label: "Routine with a long name and a custom schedule",
		part: done(
			"routines.create",
			{ name: "Support inbox" },
			{ ok: true, routine: wireJob(required("job_long")) }
		),
	},
	{
		id: "routine-every",
		label: "Routine on an interval",
		part: done(
			"routines.create",
			{ name: "Uptime check" },
			{ ok: true, routine: wireJob(required("job_every")) }
		),
	},
	{
		id: "routine-renamed",
		label: "Routine whose tool call stored another name than the node has",
		part: done(
			"routines.create",
			{ name: "Team lunch reminder" },
			{
				ok: true,
				routine: wireJob(
					scheduledJob({ id: "job_renamed", name: "Team lunch reminder" })
				),
			}
		),
	},
	{
		id: "routine-gone",
		label: "Created routine that was deleted later (after a reload)",
		part: done(
			"routines.create",
			{ name: "Old digest" },
			{
				ok: true,
				routine: wireJob(scheduledJob({ id: "job_gone", name: "Old digest" })),
			}
		),
	},
	{
		id: "routine-deleted",
		label: "Deleted routine",
		part: done(
			"routines.delete",
			{ job_id: "job_old" },
			{ deleted: true, job_id: "job_old", ok: true }
		),
	},
	{
		id: "run-ok",
		label: "Routine run",
		part: {
			...done(
				"routines.run_now",
				{ job_id: "job_daily" },
				{
					job_id: "job_daily",
					ok: true,
					routine: wireJob(required("job_daily")),
					run_id: "run_81",
					success: true,
				}
			),
			callProviderMetadata: { ryu: { completedAt: CALL_ENDED } },
		},
	},
	{
		id: "run-failed",
		label: "Routine run that failed",
		part: {
			...done(
				"routines.run_now",
				{ job_id: "job_paused" },
				{
					error:
						"agent ryu-assistant is not installed on this node; install it or pick another agent for the routine",
					job_id: "job_paused",
					ok: false,
					routine: wireJob(required("job_paused")),
					success: false,
				}
			),
			callProviderMetadata: { ryu: { completedAt: CALL_ENDED } },
		},
	},
];

function Pane({
	children,
	id,
	label,
	rtl,
}: {
	children: ReactNode;
	id: string;
	label: string;
	rtl?: boolean;
}) {
	return (
		<section
			className="flex flex-col gap-2"
			data-testid={`story-${id}`}
			dir={rtl ? "rtl" : undefined}
		>
			<h2 className="text-muted-foreground text-xs">{label}</h2>
			{children}
		</section>
	);
}

/** The row the transcript drew for these calls before the notes existed. */
function BeforeRow({ part }: { part: StoryPart }) {
	return (
		<McpTool
			mcpInfo={{
				category: "mcp",
				displayName: part.toolName,
				serverName: "mcp",
				toolName: part.toolName,
			}}
			part={part}
		/>
	);
}

function App() {
	const [log, setLog] = useState<string[]>([]);
	const host = useMemo<EventNotesHostValue>(() => {
		const note = (line: string) => setLog((lines) => [...lines, line]);
		const actions = eventNoteActions({
			api: coreApi(note),
			nodeKey: "story-node#0",
			now: () => NOW,
			openTab: (path) => note(`openTab ${path}`),
			target: { token: null, url: "http://story.invalid" },
			tl: (source, values) => formatMessage(source, values),
		});
		return { useActions: () => actions };
	}, []);
	useEffect(() => {
		const opened = (event: Event) => {
			const detail = (event as CustomEvent<{ conversationId?: string }>).detail;
			setLog((lines) => [...lines, `openChat ${detail?.conversationId ?? ""}`]);
		};
		window.addEventListener(OPEN_CONVERSATION_EVENT, opened);
		return () => window.removeEventListener(OPEN_CONVERSATION_EVENT, opened);
	}, []);

	return (
		<div className="min-h-screen bg-background p-4 text-foreground sm:p-6">
			<div className="mx-auto flex max-w-2xl flex-col gap-6">
				<h1 className="font-semibold text-lg" data-testid="story-mode">
					{BEFORE ? "Before: generic tool rows" : "Event notes"}
				</h1>
				<EventNotesHostContext.Provider value={host}>
					{PARTS.map(({ id, label, part, rtl }) => (
						<Pane id={id} key={id} label={label} rtl={rtl}>
							{BEFORE ? (
								<BeforeRow part={part} />
							) : (
								<ToolRenderer part={part} />
							)}
						</Pane>
					))}
				</EventNotesHostContext.Provider>
				{BEFORE ? null : (
					<>
						<Pane id="no-host-memory" label="Chat without a host: memory">
							<ToolRenderer part={MEMORY_SAVED} />
						</Pane>
						<Pane id="no-host-routine" label="Chat without a host: routine">
							<ToolRenderer part={ROUTINE_CREATED} />
						</Pane>
					</>
				)}
				<pre
					className="whitespace-pre-wrap break-words rounded-md bg-muted p-2 font-mono text-xs"
					data-testid="story-log"
				>
					{log.join("\n")}
				</pre>
			</div>
		</div>
	);
}

// One display zone for every run, so the times on the cards do not depend on
// the machine that takes the screenshots.
setTimezonePreference("Asia/Singapore");

if (new URLSearchParams(window.location.search).get("theme") === "dark") {
	document.documentElement.classList.add("dark");
}

const root = document.getElementById("root");
if (root) {
	createRoot(root).render(<App />);
}
