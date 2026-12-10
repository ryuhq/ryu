// `ryu-cli routines` - list, add, show, run and remove scheduled routines on
// Core's `/heartbeat/jobs` routes (apps/core/src/server/scheduled_jobs/). The
// request and response shapes mirror packages/core-client/src/schedules.ts.
// Core runs `POST /heartbeat/jobs/:id/run` to the end before it answers, so
// `run` always reports the outcome; `--wait` also waits for a run that is
// already in flight, and `--timeout` bounds every wait.

import { ApiError } from "@ryuhq/core-client/client";
import { z } from "zod";
import { tf, tr } from "../i18n/translate.ts";
import { asRecord, callCore } from "./builtins/shared.ts";
import { parseCommandFlags } from "./commandFlags.ts";
import { LocalizedError, localize } from "./localizedText.ts";
import { formatTable, truncate } from "./output.ts";
import { type CliContext, type Command, UsageError } from "./types.ts";

export const ROUTINES_USAGE =
	"ryu-cli routines <list | add <name> | show <id> | run <id> | rm <id>> [--json]";
const ADD_USAGE =
	'ryu-cli routines add <name> (--every <interval> | --cron "<expr>" [--tz <zone>]) --agent <id> --prompt "<text>" [--model <id>] [--disabled]';
const RUN_USAGE = "ryu-cli routines run <id> [--wait] [--timeout <seconds>]";

/** Every flag of every subcommand, so the router can find the subcommand. */
const ALL_FLAGS = {
	values: ["--every", "--cron", "--tz", "--prompt", "--model", "--timeout"],
	switches: ["--disabled", "--wait"],
};

const DEFAULT_TIMEOUT_SECONDS = 600;
const POLL_INTERVAL_MS = 1000;

const recordSchema = z.looseObject({
	error: z.string().nullish(),
	finished_at: z.string(),
	outcome: z.string(),
	run_id: z.string().nullish(),
	started_at: z.string(),
});
const jobSchema = z.looseObject({
	enabled: z.boolean().nullish(),
	history: z.array(recordSchema).nullish(),
	id: z.string(),
	last_outcome: z.string().nullish(),
	last_run_at: z.string().nullish(),
	name: z.string(),
	schedule: z.looseObject({
		expr: z.string().nullish(),
		interval: z.string().nullish(),
		kind: z.string(),
		tz: z.string().nullish(),
	}),
	target: z.looseObject({
		agent_id: z.string().nullish(),
		plugin_id: z.string().nullish(),
		type: z.string(),
		workflow_id: z.string().nullish(),
	}),
});
type Job = z.infer<typeof jobSchema>;
const listSchema = z.looseObject({ jobs: z.array(jobSchema).nullish() });
const oneSchema = z.looseObject({ job: jobSchema });
const runSchema = z.looseObject({
	error: z.string().nullish(),
	run_id: z.string().nullish(),
	success: z.boolean(),
});
type RunOutcome = z.infer<typeof runSchema>;

function jobPath(id: string): string {
	return `/heartbeat/jobs/${encodeURIComponent(id)}`;
}

function scheduleText(job: Job): string {
	const { schedule } = job;
	if (schedule.kind === "every") {
		return tf("every {interval}", { interval: schedule.interval ?? "" });
	}
	const expr = schedule.expr ?? "";
	return schedule.tz
		? tf("cron {expr} ({zone})", { expr, zone: schedule.tz })
		: tf("cron {expr}", { expr });
}

function targetText(job: Job): string {
	const { target } = job;
	const id = target.agent_id ?? target.workflow_id ?? target.plugin_id;
	return id ? `${target.type}:${id}` : target.type;
}

function lastRunText(job: Job): string {
	if (!(job.last_outcome && job.last_run_at)) {
		return "-";
	}
	return `${job.last_outcome} ${job.last_run_at}`;
}

function requireId(id: string | undefined, usage: string): string {
	if (!id) {
		throw new UsageError(
			localize("Missing routine id. Usage: {usage}", { usage })
		);
	}
	return id;
}

function printJson(
	ctx: CliContext,
	value: Parameters<typeof JSON.stringify>[0]
) {
	ctx.io.out(`${JSON.stringify(value, null, 2)}\n`);
}

async function listRoutines(ctx: CliContext): Promise<number> {
	const result = await callCore(ctx, "/heartbeat/jobs?include=app_jobs", {
		method: "GET",
	});
	if (ctx.flags.json) {
		printJson(ctx, result);
		return 0;
	}
	const jobs = listSchema.parse(result).jobs ?? [];
	if (jobs.length === 0) {
		ctx.io.out(
			`${tr("No routines yet. Add one with 'ryu-cli routines add'.")}\n`
		);
		return 0;
	}
	const rows = jobs.map((job) => [
		job.id,
		truncate(job.name, 32),
		scheduleText(job),
		targetText(job),
		job.enabled === false ? tr("No") : tr("Yes"),
		lastRunText(job),
	]);
	ctx.io.out(
		`${formatTable(["ID", "NAME", "SCHEDULE", "TARGET", "ENABLED", "LAST RUN"], rows)}\n`
	);
	return 0;
}

async function addRoutine(ctx: CliContext): Promise<number> {
	const flags = parseCommandFlags(
		ctx.rawArgs,
		{
			values: ["--every", "--cron", "--tz", "--prompt", "--model"],
			switches: ["--disabled"],
		},
		ADD_USAGE
	);
	const name = flags.positional.slice(1).join(" ").trim();
	const every = flags.values.get("--every");
	const cron = flags.values.get("--cron");
	const prompt = flags.values.get("--prompt")?.trim();
	const agent = ctx.flags.agent?.trim();
	if (!(name && prompt && agent) || Boolean(every) === Boolean(cron)) {
		throw new UsageError(localize("Usage: {usage}", { usage: ADD_USAGE }));
	}
	const tz = flags.values.get("--tz");
	const schedule = cron
		? { kind: "cron", expr: cron, ...(tz ? { tz } : {}) }
		: { kind: "every", interval: every ?? "" };
	const model = flags.values.get("--model");
	// The same body the desktop's schedules client sends (toJobBody).
	const result = await callCore(ctx, "/heartbeat/jobs", {
		method: "POST",
		body: {
			name,
			schedule,
			target: {
				type: "agent",
				agent_id: agent,
				prompt,
				...(model ? { model } : {}),
			},
			enabled: !flags.switches.has("--disabled"),
			require_approval: false,
		},
	});
	if (ctx.flags.json) {
		printJson(ctx, result);
		return 0;
	}
	const job = oneSchema.parse(result).job;
	ctx.io.out(
		`${tf("Added routine {name} ({id}).", { id: job.id, name: job.name })}\n${tf("Run it now with: ryu-cli routines run {id}", { id: job.id })}\n`
	);
	return 0;
}

async function fetchJob(ctx: CliContext, id: string): Promise<Job> {
	const result = await callCore(ctx, jobPath(id), { method: "GET" });
	return oneSchema.parse(result).job;
}

async function showRoutine(ctx: CliContext): Promise<number> {
	const flags = parseCommandFlags(ctx.rawArgs, {}, ROUTINES_USAGE);
	const id = requireId(flags.positional[1], ROUTINES_USAGE);
	const result = await callCore(ctx, jobPath(id), { method: "GET" });
	if (ctx.flags.json) {
		printJson(ctx, result);
		return 0;
	}
	const job = oneSchema.parse(result).job;
	const last = job.history?.at(-1);
	const rows = [
		[tr("Name"), job.name],
		[tr("ID"), job.id],
		[tr("Schedule"), scheduleText(job)],
		[tr("Target"), targetText(job)],
		[tr("Enabled"), job.enabled === false ? tr("No") : tr("Yes")],
		[tr("Last run"), last ? `${last.outcome} ${last.finished_at}` : "-"],
	];
	if (last?.run_id) {
		rows.push([tr("Run ID"), last.run_id]);
	}
	if (last?.error) {
		rows.push([tr("Error"), last.error]);
	}
	ctx.io.out(
		`${rows.map(([label, value]) => `${label}: ${value}`).join("\n")}\n`
	);
	return 0;
}

function timeoutSeconds(raw: string | undefined): number {
	if (raw === undefined) {
		return DEFAULT_TIMEOUT_SECONDS;
	}
	const value = Number(raw);
	if (!Number.isFinite(value) || value <= 0) {
		throw new UsageError(
			localize("--timeout must be a positive number of seconds.")
		);
	}
	return value;
}

function timedOut(id: string, seconds: number): LocalizedError {
	return new LocalizedError(
		localize(
			"Routine {id} did not finish within {seconds, plural, one {# second} other {# seconds}}. Check it later with: ryu-cli routines show {id}",
			{ id, seconds }
		)
	);
}

function isAbort(error: unknown): boolean {
	return (
		error instanceof Error &&
		(error.name === "TimeoutError" || error.name === "AbortError")
	);
}

/** Wait for the run already in flight: Core records it when it ends. */
async function waitForInFlight(
	ctx: CliContext,
	id: string,
	deadline: number,
	seconds: number
): Promise<RunOutcome> {
	const before = (await fetchJob(ctx, id)).history?.length ?? 0;
	for (;;) {
		const left = deadline - Date.now();
		if (left <= 0) {
			throw timedOut(id, seconds);
		}
		await new Promise((resolve) =>
			setTimeout(resolve, Math.min(POLL_INTERVAL_MS, left))
		);
		const history = (await fetchJob(ctx, id)).history ?? [];
		const last = history.at(-1);
		if (history.length > before && last) {
			return {
				error: last.error ?? null,
				run_id: last.run_id ?? null,
				success: last.outcome === "success",
			};
		}
	}
}

async function startRun(
	ctx: CliContext,
	id: string,
	seconds: number
): Promise<RunOutcome> {
	if (!ctx.api.call) {
		throw new Error("This command requires the live Core client.");
	}
	const result = await ctx.api.call(ctx.target, `${jobPath(id)}/run`, {
		method: "POST",
		signal: AbortSignal.timeout(seconds * 1000),
	});
	return runSchema.parse(result);
}

async function runRoutine(ctx: CliContext): Promise<number> {
	const flags = parseCommandFlags(
		ctx.rawArgs,
		{ values: ["--timeout"], switches: ["--wait"] },
		RUN_USAGE
	);
	const id = requireId(flags.positional[1], RUN_USAGE);
	const seconds = timeoutSeconds(flags.values.get("--timeout"));
	const deadline = Date.now() + seconds * 1000;
	let outcome: RunOutcome;
	try {
		outcome = await startRun(ctx, id, seconds);
	} catch (error) {
		if (isAbort(error)) {
			throw timedOut(id, seconds);
		}
		const inFlight = error instanceof ApiError && error.status === 409;
		if (!(inFlight && flags.switches.has("--wait"))) {
			throw error;
		}
		outcome = await waitForInFlight(ctx, id, deadline, seconds);
	}
	if (ctx.flags.json) {
		printJson(ctx, { id, ...outcome });
	} else if (outcome.success && outcome.run_id) {
		ctx.io.out(
			`${tf("Routine {id} succeeded. Run ID: {runId}", { id, runId: outcome.run_id })}\n`
		);
	} else if (outcome.success) {
		ctx.io.out(`${tf("Routine {id} succeeded.", { id })}\n`);
	} else {
		const reason = outcome.error ?? tr("no reason given");
		ctx.io.err(`${tf("Routine {id} failed: {reason}", { id, reason })}\n`);
	}
	return outcome.success ? 0 : 1;
}

async function removeRoutine(ctx: CliContext): Promise<number> {
	const flags = parseCommandFlags(ctx.rawArgs, {}, ROUTINES_USAGE);
	const id = requireId(flags.positional[1], ROUTINES_USAGE);
	const result = await callCore(ctx, jobPath(id), { method: "DELETE" });
	if (asRecord(result)?.success === false) {
		throw new LocalizedError(
			localize("Core did not remove routine {id}.", { id })
		);
	}
	if (ctx.flags.json) {
		printJson(ctx, result ?? { success: true });
		return 0;
	}
	ctx.io.out(`${tf("Removed routine {id}.", { id })}\n`);
	return 0;
}

const SUBCOMMANDS = new Map<string, (ctx: CliContext) => Promise<number>>([
	["add", addRoutine],
	["delete", removeRoutine],
	["list", listRoutines],
	["ls", listRoutines],
	["remove", removeRoutine],
	["rm", removeRoutine],
	["run", runRoutine],
	["show", showRoutine],
]);

/** `ryu-cli routines …` - scheduled routines on the active node. */
export const routinesCommand: Command = {
	name: "routines",
	aliases: ["routine"],
	summary: "List, add, show, run or remove scheduled routines",
	usage: "ryu-cli routines <list|add|show|run|rm> …",
	run: async (ctx) => {
		const sub =
			parseCommandFlags(ctx.rawArgs, ALL_FLAGS, ROUTINES_USAGE).positional[0] ??
			"list";
		const handler = SUBCOMMANDS.get(sub);
		if (!handler) {
			throw new UsageError(
				localize("Usage: {usage}", { usage: ROUTINES_USAGE })
			);
		}
		return await handler(ctx);
	},
};
