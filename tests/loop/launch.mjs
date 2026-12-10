#!/usr/bin/env node
// Layer (c): the installed desktop app starts, the Core it starts answers and
// lists the `ryu` agent, and quitting the app stops that Core. Every step saves
// its evidence; with `--shots on` also a screenshot of the app window only. See README.md.
//
// Usage: node tests/loop/launch.mjs --app <app binary> --data <new empty folder>
//        --out <folder> [--identifier <bundle id, macOS quit>] [--wait-s 60]
//        [--core-bin p --gateway-bin p --cli-bin p] [--shots on]
// Without the --*-bin overrides the app installs its own runtime from the
// release, which proves the bundled installer too (needs api.github.com).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	busyPorts,
	CORE_PORT,
	createRecorder,
	httpJson,
	IS_WIN,
	isAlive,
	isolatedEnv,
	log,
	parseArgs,
	redact,
	seconds,
	shotsOn,
	sleep,
	startLogged,
	stopTree,
	TEST_PORTS,
} from "./lib.mjs";

const CORE = `http://127.0.0.1:${CORE_PORT}`;

async function coreAnswers() {
	try {
		return (await httpJson(`${CORE}/api/health`, { timeoutMs: 3000 })).status === 200;
	} catch {
		return false;
	}
}

function readNodeToken(dataDir) {
	const file = join(dataDir, "secrets", "node-auth.token");
	return existsSync(file) ? readFileSync(file, "utf8").trim() : null;
}

function quitApp(app, identifier) {
	if (process.platform === "darwin") {
		return spawnSync("osascript", ["-e", `quit app id "${identifier}"`], {
			encoding: "utf8",
			timeout: 60_000,
		});
	}
	if (IS_WIN) {
		// No /F: a normal close request, as a user closing the window sends.
		return spawnSync("taskkill", ["/PID", String(app.pid)], {
			encoding: "utf8",
			timeout: 60_000,
			windowsHide: true,
		});
	}
	process.kill(app.pid, "SIGTERM");
	return { status: 0 };
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	if (!(args.app && args.data && args.out)) {
		log("usage: node tests/loop/launch.mjs --app <binary> --data <empty folder> --out <folder>");
		return 2;
	}
	const appBin = resolve(args.app);
	const dataDir = resolve(args.data);
	const out = resolve(args.out);
	const identifier = args.identifier || "ai.amajor.ryu.desktop";
	if (existsSync(dataDir) && readdirSync(dataDir).length > 0) {
		log(`--data must be new or empty: ${dataDir}`);
		return 2;
	}
	mkdirSync(join(dataDir, "state"), { recursive: true });
	mkdirSync(join(out, "logs"), { recursive: true });
	const busy = await busyPorts(TEST_PORTS);
	if (busy.length > 0) {
		log(`ports in use, not starting: ${busy.join(", ")}`);
		return 3;
	}
	const secrets = [];
	let app = null;
	const recorder = createRecorder(out, {
		shots: shotsOn(args.shots),
		windowPid: () => (app && isAlive(app.pid) ? app.pid : null),
		secrets,
	});
	const { step } = recorder;
	const report = { started_at: new Date().toISOString(), app: appBin, identifier };

	try {
		await step("app_starts", async (note) => {
			// The local node, so the app runs Core on this machine without asking.
			const nodes = {
				default: "local",
				nodes: [{ name: "local", url: CORE, token: null }],
			};
			writeFileSync(join(dataDir, "state", "nodes.json"), JSON.stringify(nodes, null, 2));
			const env = isolatedEnv({
				dataDir,
				extra: {
					RYU_CORE_BIN: args["core-bin"] ? resolve(args["core-bin"]) : undefined,
					RYU_GATEWAY_BIN: args["gateway-bin"] ? resolve(args["gateway-bin"]) : undefined,
					RYU_CLI_BIN: args["cli-bin"] ? resolve(args["cli-bin"]) : undefined,
				},
			});
			app = startLogged(appBin, [], {
				env,
				cwd: dataDir,
				logFile: join(out, "logs", "app.log"),
				hide: false,
			});
			const wait = seconds(args["wait-s"], 60);
			await sleep(wait);
			note({ pid: app.pid, waited_ms: wait, exit: app.exitInfo });
			if (app.exitInfo || !isAlive(app.pid)) {
				throw new Error(`the app exited: ${JSON.stringify(app.exitInfo)}`);
			}
			return { pid: app.pid };
		});

		await step("core_answers", async (note) => {
			const deadline = Date.now() + seconds(args["core-wait-s"], 240);
			while (!(await coreAnswers()) && Date.now() < deadline) {
				await sleep(3000);
			}
			const token = readNodeToken(dataDir);
			if (token) {
				secrets.push(token);
			}
			const agents = await httpJson(`${CORE}/api/agents`, { token, timeoutMs: 15_000 });
			const ids = (agents.json?.agents ?? []).map((agent) => agent?.id);
			note({ request: "GET /api/agents", status: agents.status, ids, token_file: Boolean(token) });
			if (!ids.includes("ryu")) {
				throw new Error(`GET /api/agents has no ryu (HTTP ${agents.status})`);
			}
			return { agents: ids };
		});

		await step("window", async (note) => {
			note({ app_alive: app ? isAlive(app.pid) : false });
			return { app_alive: app ? isAlive(app.pid) : false };
		});

		await step("quit_stops_core", async (note) => {
			if (!app || app.exitInfo) {
				throw new Error("the app is not running");
			}
			const quit = quitApp(app, identifier);
			note({ quit_exit: quit.status, quit_error: quit.error?.message, stderr: quit.stderr });
			const deadline = Date.now() + seconds(args["quit-timeout-s"], 15);
			let stopped = false;
			while (Date.now() < deadline) {
				if (!(await coreAnswers())) {
					stopped = true;
					break;
				}
				await sleep(1000);
			}
			note({ core_stopped: stopped, app_alive: isAlive(app.pid) });
			if (!stopped) {
				throw new Error("Core still answers after the app was asked to quit");
			}
			return { core_stopped: true, app_alive: isAlive(app.pid) };
		});
	} finally {
		await stopTree(app);
		await sleep(3000);
		report.core_after_cleanup = (await coreAnswers()) ? "still answers (orphaned)" : "stopped";
	}

	report.finished_at = new Date().toISOString();
	report.steps = recorder.steps;
	report.ok = recorder.steps.every((item) => item.ok);
	writeFileSync(join(out, "launch-report.json"), redact(JSON.stringify(report, null, 2), secrets));
	log(report.ok ? "LAUNCH PASSED" : "LAUNCH FAILED");
	return report.ok ? 0 : 1;
}

process.exitCode = await main();
