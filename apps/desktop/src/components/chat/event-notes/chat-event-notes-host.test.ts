import { describe, expect, test } from "bun:test";
import { formatMessage } from "@ryu/i18n/lite";
import type { LiteralMessage } from "@ryu/i18n/react";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import { ApiError } from "@/src/lib/api/client-api-error.ts";
import type { JobUpdateInput, ScheduledJob } from "@/src/lib/api/schedules.ts";

const { chatEventNotesHost, eventNoteActions, useChatEventNoteActions } =
	await import("./chat-event-notes-host.ts");

type Api = NonNullable<Parameters<typeof eventNoteActions>[0]["api"]>;

const TARGET: ApiTarget = {
	token: "node-token",
	url: "http://127.0.0.1:7980",
	userJwt: null,
};
const tl: LiteralMessage = (source, values) => formatMessage(source, values);

function job(overrides: Partial<ScheduledJob> = {}): ScheduledJob {
	return {
		appId: null,
		createdAt: "2026-11-01T00:00:00Z",
		enabled: true,
		history: [],
		id: "job-1",
		lastOutcome: null,
		lastRunAt: null,
		name: "Morning brief",
		ownerApp: null,
		requireApproval: false,
		schedule: { expr: "0 9 * * *", kind: "cron", tz: "Europe/Lisbon" },
		system: false,
		target: {
			agentId: "ryu assistant/1",
			conversationId: "conv-7",
			prompt: "Summarise my inbox",
			type: "agent",
		},
		updatedAt: "2026-11-01T00:00:00Z",
		...overrides,
	};
}

interface Calls {
	deleted: string[];
	fetched: number;
	ran: string[];
	read: string[];
	targets: ApiTarget[];
	updated: { id: string; input: JobUpdateInput }[];
}

/** A recording stand-in for the Core clients. */
function fakeApi(overrides: Partial<Api> = {}): { api: Api; calls: Calls } {
	const calls: Calls = {
		deleted: [],
		fetched: 0,
		ran: [],
		read: [],
		targets: [],
		updated: [],
	};
	const api: Api = {
		deleteMemory: (target, id) => {
			calls.targets.push(target);
			calls.deleted.push(id);
			return Promise.resolve(true);
		},
		fetchJobs: (target) => {
			calls.targets.push(target);
			calls.fetched += 1;
			return Promise.resolve([job(), job({ id: "job-2", name: "Other" })]);
		},
		getMemory: (target, id) => {
			calls.targets.push(target);
			calls.read.push(id);
			return Promise.resolve({ content: "Prefers short answers" });
		},
		runJobNow: (target, id) => {
			calls.targets.push(target);
			calls.ran.push(id);
			return Promise.resolve("run-1");
		},
		updateJob: (target, id, input) => {
			calls.targets.push(target);
			calls.updated.push({ id, input });
			return Promise.resolve(job({ enabled: input.enabled ?? true, id }));
		},
		...overrides,
	};
	return { api, calls };
}

function actions(api: Api, openTab?: (path: string) => void) {
	return eventNoteActions({
		api,
		nodeKey: "http://127.0.0.1:7980#0",
		now: () => Date.UTC(2026, 10, 16, 0, 0, 0),
		openTab,
		target: TARGET,
		tl,
	});
}

describe("memory actions", () => {
	test("loadMemory returns the text Core has under the id", async () => {
		const { api, calls } = fakeApi();
		expect(await actions(api).loadMemory("mem-1")).toBe(
			"Prefers short answers"
		);
		expect(calls.read).toEqual(["mem-1"]);
		expect(calls.targets).toEqual([TARGET]);
	});

	test("loadMemory answers null for a memory Core no longer has", async () => {
		const { api } = fakeApi({
			getMemory: () =>
				Promise.reject(new ApiError("/api/memory/mem-1", 404, "not found")),
		});
		expect(await actions(api).loadMemory("mem-1")).toBeNull();
	});

	test("loadMemory rejects when Core cannot be asked, so the note does not claim the memory is gone", async () => {
		const refused = fakeApi({
			getMemory: () => Promise.reject(new ApiError("/api/memory/mem-1", 403)),
		});
		await expect(actions(refused.api).loadMemory("mem-1")).rejects.toThrow(
			"failed: 403"
		);
		const offline = fakeApi({
			getMemory: () => Promise.reject(new TypeError("fetch failed")),
		});
		await expect(actions(offline.api).loadMemory("mem-1")).rejects.toThrow(
			"fetch failed"
		);
	});

	test("an id from the stored tool call stays one path segment", async () => {
		const { api, calls } = fakeApi();
		const hostile = "../../heartbeat/jobs/job-1?x=1#y";
		await actions(api).loadMemory(hostile);
		await actions(api).forgetMemory(hostile);
		const encoded = "..%2F..%2Fheartbeat%2Fjobs%2Fjob-1%3Fx%3D1%23y";
		expect(calls.read).toEqual([encoded]);
		expect(calls.deleted).toEqual([encoded]);
	});

	test("forgetMemory deletes the memory, and a memory that was already gone is not an error", async () => {
		const { api, calls } = fakeApi();
		await actions(api).forgetMemory("mem-1");
		expect(calls.deleted).toEqual(["mem-1"]);
		const gone = fakeApi({ deleteMemory: () => Promise.resolve(false) });
		await expect(
			actions(gone.api).forgetMemory("mem-1")
		).resolves.toBeUndefined();
	});

	test("forgetMemory rejects with Core's refusal", async () => {
		const { api } = fakeApi({
			deleteMemory: () =>
				Promise.reject(new ApiError("/api/memory/mem-1", 500, "store locked")),
		});
		await expect(actions(api).forgetMemory("mem-1")).rejects.toThrow(
			"failed: 500"
		);
	});

	test("openMemories opens the Memory library, and does nothing on a surface with no tabs", () => {
		const opened: string[] = [];
		const { api } = fakeApi();
		actions(api, (path) => opened.push(path)).openMemories();
		expect(opened).toEqual(["/library/memory"]);
		expect(() => actions(api).openMemories()).not.toThrow();
	});
});

describe("routine actions", () => {
	test("loadRoutine finds the routine by its exact id", async () => {
		const { api, calls } = fakeApi();
		const live = await actions(api).loadRoutine("job-2");
		expect(live?.id).toBe("job-2");
		expect(live?.name).toBe("Other");
		expect(calls.fetched).toBe(1);
	});

	test("loadRoutine answers null for a routine Core no longer lists", async () => {
		const { api } = fakeApi();
		expect(await actions(api).loadRoutine("job-9")).toBeNull();
		// A prefix of a real id is another id.
		expect(await actions(api).loadRoutine("job")).toBeNull();
	});

	test("loadRoutine rejects when the list cannot be read", async () => {
		const { api } = fakeApi({
			fetchJobs: () => Promise.reject(new ApiError("/heartbeat/jobs", 401)),
		});
		await expect(actions(api).loadRoutine("job-1")).rejects.toThrow(
			"failed: 401"
		);
	});

	test("setRoutineEnabled sends only the switch and returns Core's record", async () => {
		const { api, calls } = fakeApi();
		const paused = await actions(api).setRoutineEnabled("job-1", false);
		expect(calls.updated).toEqual([{ id: "job-1", input: { enabled: false } }]);
		expect(paused.enabled).toBe(false);
		expect(paused.id).toBe("job-1");
		const resumed = await actions(api).setRoutineEnabled("job-1", true);
		expect(resumed.enabled).toBe(true);
	});

	test("runRoutine runs the routine once and rejects with Core's reason when the run failed", async () => {
		const { api, calls } = fakeApi();
		await expect(actions(api).runRoutine("job-1")).resolves.toBeUndefined();
		expect(calls.ran).toEqual(["job-1"]);
		const failing = fakeApi({
			runJobNow: () => Promise.reject(new Error("agent is not installed")),
		});
		await expect(actions(failing.api).runRoutine("job-1")).rejects.toThrow(
			"agent is not installed"
		);
	});

	test("openRoutine opens the agent's editor with the agent id as one path segment", async () => {
		const opened: string[] = [];
		const { api } = fakeApi();
		const withTabs = actions(api, (path) => opened.push(path));
		const live = await withTabs.loadRoutine("job-1");
		if (!live) {
			throw new Error("routine not found");
		}
		withTabs.openRoutine(live);
		expect(opened).toEqual(["/agents/ryu%20assistant%2F1/edit"]);
		// A routine with no agent (a workflow job) has nowhere to open.
		withTabs.openRoutine({ ...live, agentId: null });
		expect(opened).toHaveLength(1);
		expect(() => actions(api).openRoutine(live)).not.toThrow();
	});

	test("describeRoutine reads the clock passed in, with no request", async () => {
		const { api, calls } = fakeApi();
		const host = actions(api);
		const live = await host.loadRoutine("job-1");
		if (!live) {
			throw new Error("routine not found");
		}
		const requests = calls.targets.length;
		const view = host.describeRoutine(live);
		expect(view.nextRunAt).toBe(Date.UTC(2026, 10, 16, 9, 0, 0));
		expect(view.scheduleLabel).not.toBe("");
		expect(calls.targets).toHaveLength(requests);
	});
});

describe("host value", () => {
	test("carries the node key it was built for", () => {
		const { api } = fakeApi();
		expect(actions(api).nodeKey).toBe("http://127.0.0.1:7980#0");
	});

	test("is a constant whose hook is the chat's own", () => {
		expect(chatEventNotesHost.useActions).toBe(useChatEventNoteActions);
	});
});
