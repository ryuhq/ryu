#!/usr/bin/env node
// The v1 loop through Core's HTTP API: install (Core answers), sign in (the
// node token), pick an agent, chat, connect an app (a stub MCP server) and run
// a routine. Every step saves its evidence. A failed step is a
// finding, not a stop: the next step still runs. See README.md.
//
// Usage: LOOP_TOKEN=<node token> node tests/loop/loop.mjs --core <url> --out <dir>
//        [--agent ryu]
// run.mjs starts an isolated Core and calls runLoop() directly.
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	createRecorder,
	httpJson,
	log,
	parseArgs,
	redact,
	seconds,
	shotsOn,
	sleep,
	streamText,
} from "./lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ECHO_TEXT = "LOOP-ECHO-7";

/** Every string in `value` that names the tool, the qualified id first. */
function toolIds(value, tool, found = []) {
	if (typeof value === "string") {
		if (value === tool || value.endsWith(`.${tool}`) || value.endsWith(`__${tool}`)) {
			found.push(value);
		}
	} else if (Array.isArray(value)) {
		for (const item of value) {
			toolIds(item, tool, found);
		}
	} else if (value && typeof value === "object") {
		for (const item of Object.values(value)) {
			toolIds(item, tool, found);
		}
	}
	return [...new Set(found)].sort((a, b) => Number(b.includes(".")) - Number(a.includes(".")));
}

export async function runLoop(options) {
	const core = String(options.core).replace(/\/$/, "");
	const token = options.token;
	const out = resolve(options.out);
	const agent = options.agent || "ryu";
	const recorder = createRecorder(out, {
		// Layer (a) has no app window, so `--shots on` records why each step has none.
		shots: shotsOn(options.shots),
		secrets: [token],
	});
	const { step } = recorder;
	const api = (path, init = {}) => httpJson(`${core}${path}`, { token, ...init });
	const report = {
		started_at: new Date().toISOString(),
		core,
		agent,
		platform: `${process.platform}-${process.arch}`,
	};

	await step("install", async (note) => {
		const deadline = Date.now() + seconds(options["health-wait-s"], 120);
		let last = null;
		while (Date.now() < deadline) {
			try {
				last = await httpJson(`${core}/api/health`, { timeoutMs: 5000 });
				if (last.status === 200) {
					note({ request: "GET /api/health", status: 200, body: last.text.slice(0, 2000) });
					return { health: last.json ?? last.text.slice(0, 200) };
				}
			} catch (error) {
				last = { error: String(error?.message ?? error) };
			}
			await sleep(2000);
		}
		note({ request: "GET /api/health", last });
		throw new Error(`Core did not answer /api/health (last: ${last?.status ?? last?.error})`);
	});

	await step("sign_in", async (note) => {
		const anonymous = await httpJson(`${core}/api/agents`, { timeoutMs: 10_000 }).catch(
			(error) => ({ status: 0, text: String(error?.message ?? error) })
		);
		const signed = await api("/api/agents", { timeoutMs: 10_000 });
		note({ request: "GET /api/agents without the node token", status: anonymous.status });
		note({ request: "GET /api/agents with the node token", status: signed.status });
		if (signed.status !== 200) {
			throw new Error(`Core refused the node token: HTTP ${signed.status}`);
		}
		return { without_token: anonymous.status, with_token: signed.status };
	});

	await step("pick_agent", async (note) => {
		const deadline = Date.now() + seconds(options["agent-wait-s"], 300);
		let row;
		let last;
		do {
			last = await api("/api/agents", { timeoutMs: 15_000 });
			const agents = Array.isArray(last.json?.agents) ? last.json.agents : [];
			row = agents.find((item) => item?.id === agent);
			if (row && row.installed !== false) {
				break;
			}
			await sleep(5000);
		} while (Date.now() < deadline);
		note({ request: "GET /api/agents", status: last.status, row: row ?? null });
		if (!row) {
			throw new Error(`agent ${agent} is not in GET /api/agents (HTTP ${last.status})`);
		}
		if (row.installed === false) {
			throw new Error(`agent ${agent} still says installed: false`);
		}
		return { id: row.id, name: row.name, installed: row.installed ?? null };
	});

	await step("chat", async (note) => {
		const body = { messages: [{ role: "user", content: "say LOOP-OK" }], agent_id: agent };
		const reply = await streamText(`${core}/api/chat/stream`, {
			token,
			body,
			timeoutMs: seconds(options["chat-wait-s"], 300),
			until: (raw, text) => text.includes("LOOP-OK") || raw.includes("LOOP-OK"),
		});
		note({
			request: "POST /api/chat/stream",
			body,
			status: reply.status,
			text: reply.text.slice(0, 4000),
			raw: reply.raw.slice(0, 8000),
		});
		if (reply.status !== 200) {
			throw new Error(`HTTP ${reply.status}`);
		}
		if (!(reply.text.includes("LOOP-OK") || reply.raw.includes("LOOP-OK"))) {
			throw new Error("the reply has no LOOP-OK, so the stub model was not reached");
		}
		return { reply: reply.text.slice(0, 200) };
	});

	await step("connect_app", async (note) => {
		const server = options["mcp-name"] || "loopecho";
		// The same Node that runs this test, by absolute path, so Core needs no
		// PATH lookup to start the stub.
		const body = {
			name: server,
			command: options.node || process.execPath,
			args: [join(HERE, "stub_mcp.mjs")],
			description: "Ryu loop test stub",
		};
		const added = await api("/api/mcp/servers", { method: "POST", body, timeoutMs: 30_000 });
		note({ request: "POST /api/mcp/servers", body, status: added.status, reply: added.text.slice(0, 2000) });
		if (![200, 201, 409].includes(added.status)) {
			throw new Error(`adding the MCP server: HTTP ${added.status}`);
		}
		const deadline = Date.now() + seconds(options["tools-wait-s"], 60);
		let ids = [];
		let tools;
		do {
			tools = await api("/api/mcp/tools", { timeoutMs: 30_000 });
			ids = toolIds(tools.json, "loop_echo");
			if (ids.length > 0) {
				break;
			}
			await sleep(3000);
		} while (Date.now() < deadline);
		note({
			request: "GET /api/mcp/tools",
			status: tools.status,
			found: ids,
			reply: ids.length > 0 ? undefined : tools.text.slice(0, 4000),
		});
		if (ids.length === 0) {
			throw new Error("loop_echo is not in GET /api/mcp/tools");
		}
		for (const tool of [...new Set([...ids, `${server}.loop_echo`])]) {
			const called = await api("/api/mcp/tools/call", {
				method: "POST",
				// Core runs a tool for an agent, under that agent's allowlist.
				body: { tool, agent_id: agent, arguments: { text: ECHO_TEXT } },
				timeoutMs: 60_000,
			});
			note({ request: "POST /api/mcp/tools/call", tool, status: called.status, reply: called.text.slice(0, 2000) });
			if (called.status === 200 && called.text.includes(ECHO_TEXT)) {
				return { server, tool };
			}
		}
		throw new Error(`no tool call echoed ${ECHO_TEXT}`);
	});

	await step("run_routine", async (note) => {
		const wait = seconds(options["routine-wait-s"], 300);
		const body = {
			name: "Ryu loop test routine",
			schedule: { kind: "every", interval: "24h" },
			target: { type: "agent", agent_id: agent, prompt: "say ROUTINE-OK" },
		};
		const created = await api("/heartbeat/jobs", { method: "POST", body, timeoutMs: 30_000 });
		note({ request: "POST /heartbeat/jobs", body, status: created.status, reply: created.text.slice(0, 2000) });
		const id = created.json?.job?.id;
		if (!id) {
			throw new Error(`creating the routine: HTTP ${created.status}`);
		}
		const path = `/heartbeat/jobs/${encodeURIComponent(id)}`;
		const ran = await api(`${path}/run`, { method: "POST", timeoutMs: wait });
		note({ request: "POST /heartbeat/jobs/:id/run", status: ran.status, reply: ran.text.slice(0, 2000) });
		if (![200, 202, 409].includes(ran.status)) {
			throw new Error(`run now: HTTP ${ran.status}`);
		}
		const deadline = Date.now() + wait;
		let job = null;
		do {
			job = (await api(path, { timeoutMs: 15_000 })).json?.job ?? null;
			if (job?.last_outcome) {
				break;
			}
			await sleep(3000);
		} while (Date.now() < deadline);
		note({
			request: "GET /heartbeat/jobs/:id",
			last_outcome: job?.last_outcome ?? null,
			last_run_at: job?.last_run_at ?? null,
			history: job?.history?.slice(-2) ?? [],
		});
		if (job?.last_outcome !== "success") {
			throw new Error(`last_outcome is ${job?.last_outcome ?? "unset"}`);
		}
		return { id, last_outcome: job.last_outcome, last_run_at: job.last_run_at };
	});

	report.finished_at = new Date().toISOString();
	report.steps = recorder.steps;
	report.ok = recorder.steps.every((item) => item.ok);
	writeFileSync(
		join(out, "loop-report.json"),
		redact(JSON.stringify(report, null, 2), [token])
	);
	return report;
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invoked) {
	const options = parseArgs(process.argv.slice(2));
	// The token comes from the environment, never from argv (argv is visible to
	// every process on the machine).
	options.token = process.env.LOOP_TOKEN || process.env.RYU_TOKEN;
	if (options.core && options.out && options.token) {
		const report = await runLoop(options);
		log(report.ok ? "LOOP PASSED" : "LOOP FAILED");
		process.exitCode = report.ok ? 0 : 1;
	} else {
		log("usage: LOOP_TOKEN=<node token> node tests/loop/loop.mjs --core <url> --out <dir>");
		process.exitCode = 2;
	}
}
