// Dispatch tests for `ryu-cli routines` on Core's `/heartbeat/jobs` routes.
// Core is an injected CoreApi whose `call` answers per route; every call is
// recorded so a wrong route, method or body fails the test, and a usage error
// must make no call at all.

import { expect, test } from "bun:test";
import { ApiError } from "@ryuhq/core-client/client";
import { parseCommandFlags } from "../cli/commandFlags.ts";
import { runCli } from "../cli/dispatch.ts";
import { ROUTINES_USAGE, routinesCommand } from "../cli/routines.ts";
import type { CoreApi } from "../cli/types.ts";
import { makeIo, stubApi } from "./cli-dispatch-fixtures.ts";

type CoreCall = NonNullable<CoreApi["call"]>;
type CallOptions = NonNullable<Parameters<CoreCall>[2]>;
interface Recorded {
	body?: CallOptions["body"];
	method?: CallOptions["method"];
	path: string;
	signal: boolean;
}
type Answer = (call: Recorded, index: number) => Awaited<ReturnType<CoreCall>>;

async function runRoutines(argv: string[], answer: Answer = () => ({})) {
	const calls: Recorded[] = [];
	const cap = makeIo();
	const code = await runCli(argv, {
		io: cap.io,
		api: stubApi({
			call: (_target, path, options) => {
				const call = {
					body: options?.body,
					method: options?.method,
					path,
					signal: options?.signal instanceof AbortSignal,
				};
				calls.push(call);
				try {
					return Promise.resolve(answer(call, calls.length - 1));
				} catch (error) {
					return Promise.reject(error);
				}
			},
		}),
	});
	return { calls, code, err: cap.err(), out: cap.out() };
}

const job = {
	id: "job-1",
	name: "Morning brief",
	schedule: { kind: "every", interval: "1d" },
	target: { type: "agent", agent_id: "agent-7", prompt: "Summarize" },
	enabled: true,
	created_at: "2026-11-28T00:00:00Z",
	updated_at: "2026-11-28T00:00:00Z",
	last_run_at: "2026-11-28T01:00:00Z",
	last_outcome: "failure",
	history: [
		{
			started_at: "2026-11-28T00:59:00Z",
			finished_at: "2026-11-28T01:00:00Z",
			outcome: "failure",
			run_id: null,
			error: "agent not found",
		},
	],
};

test("routines list GETs the jobs route and prints one row per routine", async () => {
	const run = await runRoutines(["routines", "list"], () => ({ jobs: [job] }));
	expect(run.code).toBe(0);
	expect(run.calls).toEqual([
		{
			body: undefined,
			method: "GET",
			path: "/heartbeat/jobs?include=app_jobs",
			signal: false,
		},
	]);
	expect(run.out).toContain("job-1");
	expect(run.out).toContain("Morning brief");
	expect(run.out).toContain("agent:agent-7");
	expect(run.out).toContain("failure 2026-11-28T01:00:00Z");
});

test("bare routines lists, and --json prints Core's reply as is", async () => {
	const reply = { jobs: [job] };
	const run = await runRoutines(["routines", "--json"], () => reply);
	expect(run.code).toBe(0);
	expect(JSON.parse(run.out)).toEqual(reply);
});

test("routines add posts an agent routine on an interval", async () => {
	const run = await runRoutines(
		[
			"routines",
			"add",
			"Morning brief",
			"--every",
			"1d",
			"--agent",
			"agent-7",
			"--prompt",
			"Summarize my inbox",
		],
		() => ({ success: true, job })
	);
	expect(run.code).toBe(0);
	expect(run.calls).toEqual([
		{
			body: {
				name: "Morning brief",
				schedule: { kind: "every", interval: "1d" },
				target: {
					type: "agent",
					agent_id: "agent-7",
					prompt: "Summarize my inbox",
				},
				enabled: true,
				require_approval: false,
			},
			method: "POST",
			path: "/heartbeat/jobs",
			signal: false,
		},
	]);
	expect(run.out).toContain("job-1");
	expect(run.out).toContain("ryu-cli routines run job-1");
});

test("routines add takes a cron schedule with a zone, a model and --disabled", async () => {
	const run = await runRoutines(
		[
			"routines",
			"add",
			"Weekly",
			"--cron=0 9 * * 1",
			"--tz",
			"Asia/Singapore",
			"--agent=agent-7",
			"--prompt",
			"Plan the week",
			"--model",
			"m-1",
			"--disabled",
			"--json",
		],
		() => ({ success: true, job })
	);
	expect(run.code).toBe(0);
	expect(run.calls[0]?.body).toEqual({
		name: "Weekly",
		schedule: { kind: "cron", expr: "0 9 * * 1", tz: "Asia/Singapore" },
		target: {
			type: "agent",
			agent_id: "agent-7",
			prompt: "Plan the week",
			model: "m-1",
		},
		enabled: false,
		require_approval: false,
	});
	expect(JSON.parse(run.out)).toEqual({ success: true, job });
});

test("routines add refuses an incomplete or ambiguous routine without calling Core", async () => {
	for (const argv of [
		["routines", "add", "x", "--every", "1h", "--prompt", "p"],
		["routines", "add", "x", "--agent", "a", "--every", "1h"],
		["routines", "add", "--agent", "a", "--every", "1h", "--prompt", "p"],
		["routines", "add", "x", "--agent", "a", "--prompt", "p"],
		[
			"routines",
			"add",
			"x",
			"--agent",
			"a",
			"--prompt",
			"p",
			"--every",
			"1h",
			"--cron",
			"* * * * *",
		],
		["routines", "add", "x", "--agent", "a", "--prompt", "p", "--bogus", "1"],
		["routines", "frob"],
		["routines", "show"],
	]) {
		const run = await runRoutines(argv);
		expect(run.code).toBe(2);
		expect(run.calls).toEqual([]);
	}
});

test("routines show prints the last run and its error", async () => {
	const run = await runRoutines(["routines", "show", "job-1"], () => ({ job }));
	expect(run.code).toBe(0);
	expect(run.calls[0]?.path).toBe("/heartbeat/jobs/job-1");
	expect(run.out).toContain("failure 2026-11-28T01:00:00Z");
	expect(run.out).toContain("agent not found");
});

test("routines run reports success with the run id and exits 0", async () => {
	const run = await runRoutines(["routines", "run", "job 1"], () => ({
		success: true,
		run_id: "run-9",
	}));
	expect(run.code).toBe(0);
	expect(run.calls).toEqual([
		{
			body: undefined,
			method: "POST",
			path: "/heartbeat/jobs/job%201/run",
			signal: true,
		},
	]);
	expect(run.out).toContain("run-9");
});

test("routines run exits 1 when the routine fails, in text and JSON", async () => {
	const failed = () => ({ success: false, error: "model offline" });
	const text = await runRoutines(["routines", "run", "job-1"], failed);
	expect(text.code).toBe(1);
	expect(text.err).toContain("model offline");
	const json = await runRoutines(
		["routines", "run", "job-1", "--json"],
		failed
	);
	expect(json.code).toBe(1);
	expect(JSON.parse(json.out)).toEqual({
		id: "job-1",
		success: false,
		error: "model offline",
	});
});

test("routines run refuses a bad timeout without calling Core", async () => {
	const run = await runRoutines(["routines", "run", "job-1", "--timeout", "0"]);
	expect(run.code).toBe(2);
	expect(run.calls).toEqual([]);
});

test("a routine already running is an error unless --wait waits for its outcome", async () => {
	const busy = () => {
		throw new ApiError(
			"/heartbeat/jobs/job-1/run",
			409,
			"routine is already running"
		);
	};
	const noWait = await runRoutines(["routines", "run", "job-1"], busy);
	expect(noWait.code).toBe(1);
	expect(noWait.calls).toHaveLength(1);

	const done = {
		started_at: "2026-11-28T02:00:00Z",
		finished_at: "2026-11-28T02:01:00Z",
		outcome: "success",
		run_id: "run-10",
		error: null,
	};
	const waited = await runRoutines(
		["routines", "run", "job-1", "--wait", "--json"],
		(call, index) => {
			if (call.method === "POST") {
				return busy();
			}
			// The first read is the baseline; the next shows the finished run.
			return index === 1
				? { job }
				: { job: { ...job, history: [...job.history, done] } };
		}
	);
	expect(waited.code).toBe(0);
	expect(waited.calls.map((call) => call.method)).toEqual([
		"POST",
		"GET",
		"GET",
	]);
	expect(JSON.parse(waited.out)).toEqual({
		id: "job-1",
		success: true,
		run_id: "run-10",
		error: null,
	});
});

test("routines rm DELETEs the routine", async () => {
	const run = await runRoutines(["routines", "rm", "job-1"], () => ({
		success: true,
	}));
	expect(run.code).toBe(0);
	expect(run.calls).toEqual([
		{
			body: undefined,
			method: "DELETE",
			path: "/heartbeat/jobs/job-1",
			signal: false,
		},
	]);
	expect(run.out).toContain("job-1");
});

test("routines answers to its name and to the routine alias", () => {
	expect(routinesCommand.name).toBe("routines");
	expect(routinesCommand.aliases).toEqual(["routine"]);
	expect(ROUTINES_USAGE.startsWith("ryu-cli routines ")).toBe(true);
});

test("command flags split values, switches and positional args", () => {
	const flags = parseCommandFlags(
		["run", "job-1", "--timeout=5", "--wait", "--json", "--node", "home"],
		{ values: ["--timeout"], switches: ["--wait"] },
		"usage"
	);
	expect(flags.positional).toEqual(["run", "job-1"]);
	expect(flags.values.get("--timeout")).toBe("5");
	expect([...flags.switches]).toEqual(["--wait"]);
});

test("command flags refuse an unknown, empty or repeated flag", () => {
	const spec = { values: ["--every"] };
	expect(() => parseCommandFlags(["--bogus"], spec, "u")).toThrow(
		"Unknown flag --bogus. Usage: u"
	);
	expect(() => parseCommandFlags(["--every"], spec, "u")).toThrow(
		"--every needs a value. Usage: u"
	);
	expect(() =>
		parseCommandFlags(["--every", "1h", "--every=2h"], spec, "u")
	).toThrow("--every was given more than once. Usage: u");
});
