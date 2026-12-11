import { describe, expect, test } from "bun:test";
import type { ScheduledJob } from "@/src/lib/api/schedules.ts";
import {
	buildRoutineRuns,
	filterRoutinesByAgent,
	groupRoutines,
	hasSystemJobs,
	nextRunAt,
	routineAgentIds,
	routineKind,
	routineRowActions,
	routinesTab,
	visibleRoutines,
} from "./routines-model.ts";

const CREATED = "2026-11-01T00:00:00.000Z";

function job(overrides: Partial<ScheduledJob> & { id: string }): ScheduledJob {
	return {
		appId: null,
		createdAt: CREATED,
		enabled: true,
		history: [],
		lastOutcome: null,
		lastRunAt: null,
		name: overrides.id,
		ownerApp: null,
		providerAccount: null,
		requireApproval: false,
		schedule: { kind: "cron", expr: "0 9 * * *", tz: "UTC" },
		system: false,
		target: { type: "agent", agentId: "agent-a", prompt: "Run" },
		updatedAt: CREATED,
		...overrides,
	};
}

describe("routinesTab", () => {
	test("keeps the three known tabs and opens Routines for anything else", () => {
		expect(routinesTab("calendar")).toBe("calendar");
		expect(routinesTab("history")).toBe("history");
		expect(routinesTab("routines")).toBe("routines");
		expect(routinesTab("toString")).toBe("routines");
		expect(routinesTab(null)).toBe("routines");
		expect(routinesTab(undefined)).toBe("routines");
	});
});

describe("the system job filter", () => {
	const agentJob = job({ id: "agent" });
	const coreJob = job({ id: "core", system: true });
	const warmup = job({ id: "warmup", ownerApp: "@ryu/warmup" });
	const pool = job({
		id: "pool",
		providerAccount: {
			accountId: "acct",
			model: "m",
			prompt: "ping",
			providerId: "p",
		},
	});
	const trigger = job({
		id: "wf-sched-flow-0",
		target: { type: "workflow", workflowId: "flow" },
	});

	test("classifies agent work, workflow triggers and system work", () => {
		expect(routineKind(agentJob)).toBe("agent");
		expect(routineKind(trigger)).toBe("workflow");
		expect(routineKind(coreJob)).toBe("system");
		expect(routineKind(warmup)).toBe("system");
		expect(routineKind(pool)).toBe("system");
	});

	test("hides system jobs unless they are asked for", () => {
		const all = [agentJob, coreJob, warmup, pool, trigger];
		expect(visibleRoutines(all, false).map((item) => item.id)).toEqual([
			"agent",
			"wf-sched-flow-0",
		]);
		expect(visibleRoutines(all, true)).toHaveLength(5);
		expect(hasSystemJobs(all)).toBe(true);
		expect(hasSystemJobs([agentJob, trigger])).toBe(false);
	});

	test("a job with no agent to run is system work, hidden like the rest", () => {
		// What the client makes of a target type it does not know, and of an
		// agent target that names no agent.
		const unknown = job({
			id: "mystery",
			target: { type: "agent", agentId: "", prompt: "" },
		});
		expect(routineKind(unknown)).toBe("system");
		expect(visibleRoutines([agentJob, unknown], false)).toEqual([agentJob]);
		expect(hasSystemJobs([unknown])).toBe(true);
		expect(routineAgentIds([unknown])).toEqual([]);
	});
});

describe("what a row offers", () => {
	const agentJob = job({ id: "agent" });
	const trigger = job({
		id: "wf-sched-flow-0",
		target: { type: "workflow", workflowId: "flow" },
	});

	test("only an agent routine can be paused, run, edited or deleted", () => {
		expect(routineRowActions(routineKind(agentJob), agentJob)).toEqual({
			menu: ["run", "edit", "delete"],
			toggle: true,
		});
	});

	test("a workflow trigger is read-only: its one action opens the workflow", () => {
		const actions = routineRowActions(routineKind(trigger), trigger);
		expect(actions).toEqual({ menu: ["open-workflow"], toggle: false });
		expect(actions.menu).not.toContain("run");
		expect(actions.menu).not.toContain("delete");
		// The trigger's id alone marks it, whatever its target: with no
		// workflow to open it offers nothing, never a run.
		const odd = job({ id: "wf-sched-odd-0" });
		expect(routineKind(odd)).toBe("workflow");
		expect(routineRowActions("workflow", odd)).toEqual({
			menu: [],
			toggle: false,
		});
	});

	test("a system job offers nothing", () => {
		const system = job({ id: "core", system: true });
		const unknown = job({
			id: "mystery",
			target: { type: "agent", agentId: "", prompt: "" },
		});
		for (const item of [system, unknown]) {
			expect(routineRowActions(routineKind(item), item)).toEqual({
				menu: [],
				toggle: false,
			});
		}
	});
});

describe("grouping and the agent filter", () => {
	const jobs = [
		job({ id: "b", name: "Bravo" }),
		job({ id: "a", name: "Alpha", enabled: false }),
		job({
			id: "c",
			name: "Charlie",
			target: { type: "agent", agentId: "agent-b", prompt: "Run" },
		}),
		job({
			id: "wf-sched-x-0",
			name: "Flow",
			target: { type: "workflow", workflowId: "x" },
		}),
	];

	test("splits Active and Paused and sorts each by name", () => {
		const groups = groupRoutines(jobs);
		expect(groups.active.map((item) => item.name)).toEqual([
			"Bravo",
			"Charlie",
			"Flow",
		]);
		expect(groups.paused.map((item) => item.name)).toEqual(["Alpha"]);
	});

	test("lists each agent once and filters to one agent", () => {
		expect(routineAgentIds(jobs)).toEqual(["agent-a", "agent-b"]);
		expect(filterRoutinesByAgent(jobs, "agent-b").map((i) => i.id)).toEqual([
			"c",
		]);
		expect(filterRoutinesByAgent(jobs, null)).toHaveLength(4);
	});
});

describe("nextRunAt", () => {
	const now = new Date("2026-11-26T10:30:00.000Z");

	test("finds the next cron fire in the routine's zone", () => {
		expect(nextRunAt(job({ id: "daily" }), now)?.toISOString()).toBe(
			"2026-11-27T09:00:00.000Z"
		);
	});

	test("steps an interval from the last run", () => {
		const hourly = job({
			id: "hourly",
			lastRunAt: "2026-11-26T10:00:00.000Z",
			schedule: { kind: "every", interval: "1h" },
		});
		expect(nextRunAt(hourly, now)?.toISOString()).toBe(
			"2026-11-26T11:00:00.000Z"
		);
	});

	test("a paused routine has no next run", () => {
		expect(nextRunAt(job({ id: "paused", enabled: false }), now)).toBeNull();
	});
});

describe("buildRoutineRuns", () => {
	test("lists runs of every routine newest first with their chat", () => {
		const runs = buildRoutineRuns([
			job({
				id: "fresh",
				history: [
					{
						error: null,
						finishedAt: "2026-11-25T09:01:00.000Z",
						outcome: "success",
						runId: "agentrun_1",
						startedAt: "2026-11-25T09:00:00.000Z",
					},
				],
			}),
			job({
				id: "kept",
				target: {
					type: "agent",
					agentId: "agent-b",
					conversationId: "chat-kept",
					prompt: "Run",
				},
				history: [
					{
						error: "boom",
						finishedAt: "2026-11-26T09:01:00.000Z",
						outcome: "failure",
						runId: null,
						startedAt: "2026-11-26T09:00:00.000Z",
					},
				],
			}),
		]);
		expect(runs.map((run) => run.jobId)).toEqual(["kept", "fresh"]);
		expect(runs[0]).toMatchObject({
			agentId: "agent-b",
			conversationId: "chat-kept",
			error: "boom",
			outcome: "failure",
		});
		expect(runs[1]?.conversationId).toBe("agentrun_1");
	});
});
