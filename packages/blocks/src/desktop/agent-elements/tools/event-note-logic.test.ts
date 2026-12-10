import { describe, expect, test } from "bun:test";
import {
	type EventNotePart,
	eventNoteModel,
	eventNoteTool,
	routineSnapshot,
	storedScheduleText,
} from "./event-note-logic.ts";

// Shapes below are the ones Core writes: `ScheduledJob` from
// `scheduler/store.rs`, the `routines.*` answers from `routines_tool.rs`, the
// `/api/memory` answers that `memorystore.save` and `memorystore.delete`
// unwrap, and the working-memory answer from `memory_working.rs`.

const JOB = {
	created_at: "2026-11-19T08:00:00Z",
	enabled: true,
	history: [],
	id: "job_7f3a",
	last_outcome: null,
	last_run_at: null,
	name: "Morning briefing",
	require_approval: false,
	schedule: { expr: "0 9 * * *", kind: "cron", tz: "Europe/Lisbon" },
	target: {
		agent_id: "ryu-assistant",
		conversation_id: "conv-42",
		prompt: "Summarise my inbox.",
		type: "agent",
	},
	updated_at: "2026-11-19T08:00:00Z",
};

function done(
	toolName: string,
	input: EventNotePart["input"],
	output: EventNotePart["output"]
): EventNotePart {
	return {
		input,
		output,
		state: "output-available",
		toolCallId: "call-1",
		toolName,
		type: "dynamic-tool",
	};
}

describe("event note tool names", () => {
	test("recognises every part shape Core and MCP bridges use", () => {
		expect(eventNoteTool("dynamic-tool", "memory.store")).toBe("memory-saved");
		expect(eventNoteTool("tool-memory.store")).toBe("memory-saved");
		expect(eventNoteTool("dynamic-tool", "ryu.memorystore.save")).toBe(
			"memory-saved"
		);
		expect(eventNoteTool("tool-mcp__memory__forget")).toBe("memory-forgotten");
		expect(eventNoteTool("dynamic-tool", "memorystore.delete")).toBe(
			"memory-forgotten"
		);
		expect(
			eventNoteTool("dynamic-tool", "working_memory.update_working_memory")
		).toBe("working-memory");
		expect(eventNoteTool("dynamic-tool", "routines.create")).toBe(
			"routine-created"
		);
		expect(eventNoteTool("tool-routines.update")).toBe("routine-updated");
		expect(eventNoteTool("dynamic-tool", "routines.delete")).toBe(
			"routine-deleted"
		);
		expect(eventNoteTool("dynamic-tool", "routines.run_now")).toBe(
			"routine-run"
		);
	});

	test("leaves read-only and unrelated tools alone", () => {
		expect(eventNoteTool("dynamic-tool", "routines.list")).toBeNull();
		expect(eventNoteTool("dynamic-tool", "memory.search")).toBeNull();
		expect(eventNoteTool("dynamic-tool", "memory.context")).toBeNull();
		expect(eventNoteTool("dynamic-tool", "memory.sync")).toBeNull();
		expect(eventNoteTool("tool-Bash")).toBeNull();
		// A different server whose name only ends the same way.
		expect(eventNoteTool("dynamic-tool", "working_memory.store")).toBeNull();
		expect(eventNoteTool("dynamic-tool", "notmemory.store")).toBeNull();
	});
});

describe("memory notes", () => {
	test("a saved memory carries Core's text and id", () => {
		const model = eventNoteModel(
			done(
				"memory.store",
				{ content: "prefers metric units", scope: "user" },
				{
					memory: {
						category: "preference",
						content: "Prefers metric units.",
						id: "mem_91",
						scope: "user",
					},
				}
			)
		);
		expect(model).toEqual({
			id: "mem_91",
			kind: "memory-saved",
			text: "Prefers metric units.",
		});
	});

	test("an MCP text envelope is unwrapped", () => {
		const body = JSON.stringify({
			memory: { content: "Lives in Lisbon.", id: "mem_92" },
		});
		expect(
			eventNoteModel(
				done(
					"memorystore.save",
					{ content: "Lives in Lisbon." },
					{ content: [{ text: body, type: "text" }] }
				)
			)
		).toEqual({ id: "mem_92", kind: "memory-saved", text: "Lives in Lisbon." });
		expect(
			eventNoteModel(
				done("memorystore.save", { content: "Lives in Lisbon." }, [
					{ text: body, type: "text" },
				])
			)
		).toMatchObject({ id: "mem_92" });
	});

	test("another memory provider gives the text but no id", () => {
		expect(
			eventNoteModel(
				done("memory.store", { content: "Owns a cat." }, { stored: true })
			)
		).toEqual({ id: null, kind: "memory-saved", text: "Owns a cat." });
	});

	test("a call that did not end well keeps the generic row", () => {
		const input = { content: "Owns a cat." };
		const output = { memory: { content: "Owns a cat.", id: "mem_1" } };
		for (const state of [
			"input-streaming",
			"input-available",
			"approval-requested",
			"output-error",
		]) {
			expect(
				eventNoteModel({ ...done("memory.store", input, output), state })
			).toBeNull();
		}
		expect(
			eventNoteModel({
				...done("memory.store", input, output),
				errorText: "refused",
			})
		).toBeNull();
		expect(
			eventNoteModel(done("memory.store", input, { error: "org-bound node" }))
		).toBeNull();
		expect(
			eventNoteModel(done("memory.store", input, { ok: false }))
		).toBeNull();
		// No text anywhere: nothing to show.
		expect(eventNoteModel(done("memory.store", {}, {}))).toBeNull();
	});

	test("a forgotten memory is a note only when a row was removed", () => {
		expect(
			eventNoteModel(
				done(
					"memory.forget",
					{ id: "mem_91" },
					{ removed: true, success: true }
				)
			)
		).toEqual({ kind: "memory-forgotten" });
		expect(
			eventNoteModel(
				done(
					"memorystore.delete",
					{ id: "mem_91" },
					{ removed: false, success: true }
				)
			)
		).toBeNull();
	});

	test("a working memory update shows the new document when it has one", () => {
		const output = { mode: "template", ok: true, scope: "thread", version: 3 };
		expect(
			eventNoteModel(
				done(
					"working_memory.update_working_memory",
					{ content: "# Trip\n- Flights booked", expected_version: 2 },
					output
				)
			)
		).toEqual({ kind: "working-memory", text: "# Trip\n- Flights booked" });
		// Schema mode sends a patch, not a document.
		expect(
			eventNoteModel(
				done(
					"working_memory.update_working_memory",
					{ data: { city: "Lisbon" } },
					{ ...output, mode: "schema" }
				)
			)
		).toEqual({ kind: "working-memory", text: null });
	});
});

describe("routine notes", () => {
	test("reads Core's scheduled job", () => {
		expect(routineSnapshot(JOB)).toEqual({
			agentId: "ryu-assistant",
			conversationId: "conv-42",
			enabled: true,
			id: "job_7f3a",
			lastOutcome: null,
			lastRunAt: null,
			name: "Morning briefing",
			schedule: { expr: "0 9 * * *", kind: "cron", tz: "Europe/Lisbon" },
		});
		expect(
			routineSnapshot({
				...JOB,
				enabled: false,
				last_outcome: "failure",
				last_run_at: "2026-11-19T09:00:04Z",
				schedule: { interval: "30m", kind: "every" },
				target: { agent_id: "ryu-assistant", prompt: "Ping", type: "agent" },
			})
		).toMatchObject({
			conversationId: null,
			enabled: false,
			lastOutcome: "failure",
			lastRunAt: "2026-11-19T09:00:04Z",
			schedule: { interval: "30m", kind: "every" },
		});
		expect(routineSnapshot({ name: "No id" })).toBeNull();
		expect(routineSnapshot("job_7f3a")).toBeNull();
		expect(
			routineSnapshot({ ...JOB, schedule: { kind: "cron" } })?.schedule
		).toBeNull();
	});

	test("created and updated routines become a card", () => {
		const created = eventNoteModel(
			done(
				"routines.create",
				{ name: "Morning briefing" },
				{ ok: true, routine: JOB }
			)
		);
		expect(created).toMatchObject({
			change: "created",
			kind: "routine",
			routine: { id: "job_7f3a", name: "Morning briefing" },
		});
		const updated = eventNoteModel(
			done(
				"routines.update",
				{ enabled: false, job_id: "job_7f3a" },
				{ ok: true, routine: { ...JOB, enabled: false } }
			)
		);
		expect(updated).toMatchObject({
			change: "updated",
			kind: "routine",
			routine: { enabled: false },
		});
		// A reply without the routine has nothing to draw.
		expect(
			eventNoteModel(done("routines.create", {}, { ok: true }))
		).toBeNull();
	});

	test("a deleted routine is a note only when Core deleted it", () => {
		expect(
			eventNoteModel(
				done(
					"routines.delete",
					{ job_id: "job_7f3a" },
					{ deleted: true, job_id: "job_7f3a", ok: true }
				)
			)
		).toEqual({ kind: "routine-deleted" });
		expect(
			eventNoteModel(
				done(
					"routines.delete",
					{ job_id: "job_7f3a" },
					{ deleted: false, job_id: "job_7f3a", ok: false }
				)
			)
		).toBeNull();
	});

	test("a run line reports success with Core's finish time", () => {
		const part: EventNotePart = {
			...done(
				"routines.run_now",
				{ job_id: "job_7f3a" },
				{
					error: null,
					job_id: "job_7f3a",
					ok: true,
					routine: JOB,
					run_id: "run_1",
					success: true,
				}
			),
			callProviderMetadata: {
				ryu: {
					completedAt: 1_795_000_000_000,
					durationMs: 4200,
					startedAt: 1_794_999_995_800,
				},
			},
		};
		expect(eventNoteModel(part)).toMatchObject({
			error: null,
			kind: "routine-run",
			ok: true,
			ranAt: 1_795_000_000_000,
			routine: { conversationId: "conv-42", name: "Morning briefing" },
		});
	});

	test("a failed run is still a run line, with the reason", () => {
		expect(
			eventNoteModel(
				done(
					"routines.run_now",
					{ job_id: "job_7f3a" },
					{
						error: "agent 'ryu-assistant' is disabled",
						job_id: "job_7f3a",
						ok: false,
						routine: JOB,
						run_id: null,
						success: false,
					}
				)
			)
		).toEqual({
			error: "agent 'ryu-assistant' is disabled",
			kind: "routine-run",
			ok: false,
			ranAt: null,
			routine: routineSnapshot(JOB),
		});
		// Not a run result at all.
		expect(
			eventNoteModel(done("routines.run_now", { job_id: "job_7f3a" }, {}))
		).toBeNull();
	});
});

describe("stored schedule text", () => {
	test("shows the expression with its zone, or the interval", () => {
		expect(
			storedScheduleText({ expr: "0 9 * * *", kind: "cron", tz: "Asia/Tokyo" })
		).toBe("0 9 * * * (Asia/Tokyo)");
		expect(
			storedScheduleText({ expr: "*/5 * * * *", kind: "cron", tz: null })
		).toBe("*/5 * * * * (UTC)");
		expect(storedScheduleText({ interval: "30m", kind: "every" })).toBe("30m");
		expect(storedScheduleText(null)).toBeNull();
	});
});
