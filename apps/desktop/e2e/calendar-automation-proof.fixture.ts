import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";

// The Core jobs fixture and the editor helpers of
// calendar-automation-proof.spec.ts, kept apart so the spec stays inside the
// file size limit.

export const PROOF_PAGE = "/calendar-automation-proof.html";
export const NOW = "2026-10-01T08:00:00.000Z";

type ScheduleWire =
	| { expr: string; kind: "cron"; tz?: string }
	| { interval: string; kind: "every" };

interface AgentTargetWire {
	agent_id: string;
	conversation_id?: string | null;
	prompt: string;
	type: "agent";
}

export interface CreateJobBody {
	enabled: boolean;
	name: string;
	quick_routine?: boolean;
	require_approval: boolean;
	schedule: ScheduleWire;
	target: AgentTargetWire;
}

interface UpdateJobBody {
	enabled?: boolean;
	name?: string;
	require_approval?: boolean;
	schedule?: ScheduleWire;
	target?: AgentTargetWire;
}

export interface StoredJob extends CreateJobBody {
	created_at: string;
	history: unknown[];
	id: string;
	last_outcome: "success" | "failure" | null;
	last_run_at: string | null;
	owner_app: string | null;
	updated_at: string;
}

export interface CapturedWrite {
	body: CreateJobBody | UpdateJobBody;
	method: "POST" | "PUT";
	path: string;
}

export interface FailureResponse {
	cron?: string;
	error: string;
	method: "POST" | "PUT";
	status: number;
}

export interface CoreFixture {
	failures?: FailureResponse[];
}

export interface CoreFixtureState {
	jobReads: StoredJob[][];
	jobs: StoredJob[];
	protocol: Array<{
		event: "accepted-write" | "read-request";
		method: string;
		path: string;
		status?: number;
	}>;
	writes: CapturedWrite[];
}

function jsonResponse<FixturePayload>(body: FixturePayload, status = 200) {
	return {
		body: JSON.stringify(body),
		contentType: "application/json",
		status,
	};
}

function takeFailure(
	failures: FailureResponse[],
	method: FailureResponse["method"],
	body?: CreateJobBody | UpdateJobBody
): FailureResponse | undefined {
	const index = failures.findIndex(
		(failure) =>
			failure.method === method &&
			(failure.cron === undefined ||
				(body?.schedule?.kind === "cron" &&
					body.schedule.expr === failure.cron))
	);
	if (index < 0) {
		return undefined;
	}
	return failures.splice(index, 1)[0];
}

function makeStoredJob(body: CreateJobBody, id: string): StoredJob {
	// The request-only quick slot flag is not part of Core's saved job DTO.
	const { quick_routine: _quickRoutine, ...stored } = body;
	// Core omits a null conversation id from the saved target.
	const { conversation_id: conversationId, ...unbound } = stored.target;
	const target = conversationId === null ? unbound : { ...stored.target };
	return {
		...stored,
		target,
		created_at: NOW,
		history: [],
		id,
		last_outcome: null,
		last_run_at: null,
		owner_app: null,
		updated_at: NOW,
	};
}

export async function installCoreFixture(
	page: Page,
	{ failures = [] }: CoreFixture = {}
): Promise<CoreFixtureState> {
	const state: CoreFixtureState = {
		jobReads: [],
		jobs: [],
		writes: [],
		protocol: [],
	};
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname;
		if (request.method() === "GET" && path === "/heartbeat/jobs") {
			state.protocol.push({ event: "read-request", method: "GET", path });
		}
	});
	page.on("response", (response) => {
		const method = response.request().method();
		const path = new URL(response.url()).pathname;
		if (
			(method === "POST" || method === "PUT") &&
			path.startsWith("/heartbeat/jobs") &&
			response.ok()
		) {
			state.protocol.push({
				event: "accepted-write",
				method,
				path,
				status: response.status(),
			});
		}
	});
	const failureQueue = [...failures];

	await page.route("**/heartbeat/jobs**", async (route) => {
		const request = route.request();
		const { pathname } = new URL(request.url());
		const method = request.method();

		if (method === "GET" && pathname === "/heartbeat/jobs") {
			state.jobReads.push(structuredClone(state.jobs));
			await route.fulfill(jsonResponse({ jobs: state.jobs }));
			return;
		}

		if (method === "POST" && pathname === "/heartbeat/jobs") {
			const body = request.postDataJSON();
			state.writes.push({
				body: structuredClone(body),
				method,
				path: pathname,
			});
			const failure = takeFailure(failureQueue, method, body);
			if (failure) {
				await route.fulfill(
					jsonResponse({ success: false, error: failure.error }, failure.status)
				);
				return;
			}

			// This finite fixture has one owner/node: Core's quick slot is per agent.
			const existing = body.quick_routine
				? state.jobs.findIndex(
						(job) => job.target.agent_id === body.target.agent_id
					)
				: -1;
			const previous = state.jobs[existing];
			const job = makeStoredJob(
				body,
				previous?.id ?? `job-proof-${state.jobs.length + 1}`
			);
			if (previous) {
				job.created_at = previous.created_at;
				job.history = previous.history;
				state.jobs[existing] = job;
			} else {
				state.jobs.push(job);
			}
			await route.fulfill(jsonResponse({ success: true, job }));
			return;
		}

		if (method === "PUT" && pathname.startsWith("/heartbeat/jobs/")) {
			const body = request.postDataJSON();
			state.writes.push({
				body: structuredClone(body),
				method,
				path: pathname,
			});
			const failure = takeFailure(failureQueue, method, body);
			if (failure) {
				await route.fulfill(
					jsonResponse({ success: false, error: failure.error }, failure.status)
				);
				return;
			}

			const id = decodeURIComponent(pathname.split("/").at(-1) ?? "");
			const index = state.jobs.findIndex((job) => job.id === id);
			const current = state.jobs[index];
			if (!current || index < 0) {
				await route.fulfill(
					jsonResponse({ success: false, error: "job not found" }, 404)
				);
				return;
			}
			const updated: StoredJob = {
				...current,
				...body,
				name: body.name ?? current.name,
				schedule: body.schedule ?? current.schedule,
				target: body.target ?? current.target,
				enabled: body.enabled ?? current.enabled,
				require_approval: body.require_approval ?? current.require_approval,
				updated_at: NOW,
			};
			state.jobs[index] = updated;
			await route.fulfill(jsonResponse({ success: true, job: updated }));
			return;
		}

		await route.fulfill(
			jsonResponse(
				{ error: `Unexpected jobs request: ${method} ${pathname}` },
				404
			)
		);
	});

	await page.route("**/workflows", async (route) => {
		const request = route.request();
		if (request.method() === "GET") {
			await route.fulfill(jsonResponse({ workflows: [] }));
			return;
		}
		await route.fulfill(
			jsonResponse(
				{ error: `Unexpected workflow request: ${request.method()}` },
				404
			)
		);
	});

	return state;
}

export async function openNewRoutine(page: Page): Promise<void> {
	await expect(
		page.getByRole("button", { name: "New routine", exact: true }).first()
	).toBeVisible();
	await page
		.getByRole("button", { name: "New routine", exact: true })
		.first()
		.click();
	await expect(page.getByRole("dialog")).toBeVisible();
}

/** The one routine editor asks for a name and instructions on every path. */
export async function nameRoutine(
	page: Page,
	name: string,
	instructions: string
): Promise<void> {
	await page.getByLabel("Routine name").fill(name);
	await page.getByLabel("Instructions").fill(instructions);
}

export const makeScreenshot = async (
	page: Page,
	fileName: string
): Promise<void> => {
	const screenshotPath = path.resolve(
		import.meta.dirname,
		`harness/proof/${fileName}`
	);
	await mkdir(path.dirname(screenshotPath), { recursive: true });
	await page.screenshot({
		animations: "disabled",
		fullPage: true,
		path: screenshotPath,
	});
};
