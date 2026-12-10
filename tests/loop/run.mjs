#!/usr/bin/env node
// Layer (a) runner: starts the stub model and an isolated Core, runs the loop
// (loop.mjs) against it, stops both by process id, and writes run-report.json.
// Used by the public loop workflow and by a local run. See README.md.
//
// Usage: node tests/loop/run.mjs --core-bin <ryu-core> --gateway-bin <ryu-gateway>
//        --run-dir <new empty folder> --out <folder>
//        [--marketplace off|on]
// Exit codes: 0 loop passed, 1 a loop step failed, 2 bad arguments,
// 3 a test port is busy, 4 the stub model or Core did not start.
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	busyPorts,
	CORE_PORT,
	findOnPath,
	httpJson,
	isolatedEnv,
	log,
	parseArgs,
	randomToken,
	redact,
	STUB_LLM_PORT,
	sleep,
	startLogged,
	stopTree,
	TEST_PORTS,
} from "./lib.mjs";
import { runLoop } from "./loop.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** Files under `dir` (at most `depth` levels) whose name starts with `prefix`. */
function findFiles(dir, prefix, depth = 4, found = []) {
	if (depth < 0 || !existsSync(dir)) {
		return found;
	}
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isFile() && entry.name.toLowerCase().startsWith(prefix)) {
			found.push(path);
		}
		if (entry.isDirectory()) {
			findFiles(path, prefix, depth - 1, found);
		}
	}
	return found;
}

async function waitFor(url, ms, child) {
	const deadline = Date.now() + ms;
	while (Date.now() < deadline) {
		if (child?.exitInfo) {
			return false;
		}
		try {
			const reply = await httpJson(url, { timeoutMs: 5000 });
			if (reply.status === 200) {
				return true;
			}
		} catch {}
		await sleep(2000);
	}
	return false;
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	const missing = ["core-bin", "gateway-bin", "run-dir", "out"].filter((key) => !args[key]);
	if (missing.length > 0) {
		log(`missing --${missing.join(", --")}`);
		return 2;
	}
	const coreBin = resolve(args["core-bin"]);
	const gatewayBin = resolve(args["gateway-bin"]);
	const runDir = resolve(args["run-dir"]);
	const out = resolve(args.out);
	for (const bin of [coreBin, gatewayBin]) {
		if (!existsSync(bin)) {
			log(`not found: ${bin}`);
			return 2;
		}
	}
	// Refuse a folder that already holds something: the run deletes nothing of
	// its own accord, but it must never mix with someone else's data.
	if (existsSync(runDir) && readdirSync(runDir).length > 0) {
		log(`--run-dir must be new or empty: ${runDir}`);
		return 2;
	}
	const dataDir = join(runDir, "data");
	const logs = join(out, "logs");
	mkdirSync(dataDir, { recursive: true });
	mkdirSync(logs, { recursive: true });

	const run = {
		started_at: new Date().toISOString(),
		platform: `${process.platform}-${process.arch}`,
		core_bin: coreBin,
		gateway_bin: gatewayBin,
		run_dir: runDir,
		bun_on_path: findOnPath("bun"),
		marketplace: args.marketplace === "on" ? "on" : "off (RYU_MARKETPLACE_API_URL refused)",
	};
	const token = randomToken();
	const finish = (code, extra = {}) => {
		Object.assign(run, extra, { finished_at: new Date().toISOString(), exit_code: code });
		writeFileSync(join(out, "run-report.json"), redact(JSON.stringify(run, null, 2), [token]));
		return code;
	};

	const busy = await busyPorts(TEST_PORTS);
	if (busy.length > 0) {
		log(`ports in use, not starting: ${busy.join(", ")}`);
		return finish(3, { busy_ports: busy });
	}

	const stub = startLogged(process.execPath, [join(HERE, "stub_llm.mjs"), String(STUB_LLM_PORT)], {
		env: process.env,
		cwd: runDir,
		logFile: join(logs, "stub_llm.log"),
	});
	let core = null;
	try {
		const stubUrl = `http://127.0.0.1:${STUB_LLM_PORT}/v1/models`;
		if (!(await waitFor(stubUrl, 60_000, stub))) {
			log("the stub model did not start");
			return finish(4, { stub_exit: stub.exitInfo });
		}
		const env = isolatedEnv({
			dataDir,
			token,
			extra: {
				RYU_GATEWAY_BIN: gatewayBin,
				RYU_MARKETPLACE_API_URL: args.marketplace === "on" ? null : "http://127.0.0.1:1",
			},
		});
		core = startLogged(coreBin, [], { env, cwd: runDir, logFile: join(logs, "core.log") });
		run.core_pid = core.pid;
		log(`core started (pid ${core.pid}), data folder ${dataDir}`);
		const loop = await runLoop({
			...args,
			core: `http://127.0.0.1:${CORE_PORT}`,
			token,
			out,
		});
		run.loop_ok = loop.ok;
		run.steps = loop.steps.map(({ name, ok, ms, error }) => ({ name, ok, ms, error }));
	} finally {
		run.core_exit_before_stop = core?.exitInfo ?? null;
		await stopTree(core);
		await stopTree(stub);
		await sleep(2000);
		// Anything still listening now was left behind by this run.
		run.ports_busy_after_stop = await busyPorts(TEST_PORTS);
	}

	// What the run left behind in its own data folder: a Shadow binary would
	// mean the download switch did not hold (README, "Shadow"); a ryu-projects
	// binary answers bug row 3 (the Projects app sidecar).
	run.shadow_binaries = findFiles(dataDir, "shadow").filter((path) =>
		/[\\/]shadow(?:\.exe)?$/i.test(path)
	);
	run.projects_sidecar_files = findFiles(dataDir, "ryu-projects");
	const dataLogs = join(dataDir, "logs");
	if (existsSync(dataLogs)) {
		cpSync(dataLogs, join(logs, "data-logs"), { recursive: true });
	}
	return finish(run.loop_ok ? 0 : 1);
}

process.exitCode = await main();
