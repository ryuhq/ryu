// Shared helpers for the v1 loop test (see README.md). Plain Node 20, no
// dependencies, so a clean machine needs no bun and no install to run it.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import net from "node:net";
import { delimiter, join } from "node:path";

export const IS_WIN = process.platform === "win32";
export const CORE_PORT = 17_980;
export const STUB_LLM_PORT = 18_999;
/** Core, Gateway and sidecars with RYU_PORT_OFFSET=10000, plus the stub model. */
export const TEST_PORTS = [
	...Array.from({ length: 20 }, (_, index) => CORE_PORT + index),
	STUB_LLM_PORT,
];

export const sleep = (ms) =>
	new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

export function parseArgs(argv) {
	const out = {};
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (!arg.startsWith("--")) {
			continue;
		}
		const next = argv[index + 1];
		if (next === undefined || next.startsWith("--")) {
			out[arg.slice(2)] = "1";
		} else {
			out[arg.slice(2)] = next;
			index += 1;
		}
	}
	return out;
}

export function seconds(value, fallback) {
	const parsed = Number.parseInt(String(value ?? ""), 10);
	return (Number.isFinite(parsed) && parsed > 0 ? parsed : fallback) * 1000;
}

export function log(line) {
	process.stdout.write(`${line}\n`);
}

/** A fresh 64 hex char node token; Core ignores tokens under 32 bytes. */
export function randomToken() {
	return randomBytes(32).toString("hex");
}

export function redact(text, secrets) {
	let out = String(text);
	for (const secret of secrets) {
		if (secret) {
			out = out.split(secret).join("<redacted>");
		}
	}
	return out;
}

// Never handed to a test Core or app: the owner's Ryu settings, Shadow and
// Ghost settings, and any credential from the calling shell.
const DROP_PREFIXES = ["RYU_", "SHADOW_", "GHOST_"];
const DROP_SUFFIXES = ["_API_KEY", "_TOKEN", "_SECRET", "_PASSWORD"];

/**
 * The environment of an isolated Core: own data folder, ports 17980 and up,
 * no keychain, no PATH edits, no model downloads, no Shadow or Ghost download,
 * no analytics, and the stub model as the only model provider.
 */
export function isolatedEnv({ dataDir, token, extra = {} }) {
	const env = {};
	for (const [key, value] of Object.entries(process.env)) {
		const upper = key.toUpperCase();
		if (
			DROP_PREFIXES.some((prefix) => upper.startsWith(prefix)) ||
			DROP_SUFFIXES.some((suffix) => upper.endsWith(suffix))
		) {
			continue;
		}
		env[key] = value;
	}
	Object.assign(env, {
		RYU_DIR: dataDir,
		RYU_PROFILE: "release",
		RYU_PORT_OFFSET: "10000",
		RYU_BIND: `127.0.0.1:${CORE_PORT}`,
		RYU_KEYCHAIN: "off",
		RYU_MASTER_KEY: randomBytes(32).toString("base64"),
		RYU_SKIP_PATH_PROFILE_UPDATE: "1",
		RYU_SKIP_LOCAL_STACK_INSTALL: "1",
		RYU_DOWNLOADS_AUTORESUME: "0",
		RYU_MARKETPLACE_API_URL: "http://127.0.0.1:1",
		RYU_SHADOW_RELEASE_URL: "http://127.0.0.1:1/blocked",
		RYU_GHOST_RELEASE_URL: "http://127.0.0.1:1/blocked",
		RYU_PRODUCT_ANALYTICS_ENABLED: "false",
		RYU_CRASH_REPORTS_ENABLED: "false",
		LOCAL_LLM_URL: `http://127.0.0.1:${STUB_LLM_PORT}/v1`,
		// The stub as the node's default provider. Core refuses a default-agent
		// turn when no provider and no local model weight is configured, and the
		// local engine URL alone does not count. The key is a placeholder that
		// only the stub reads.
		RYU_DEFAULT_LLM_BASE_URL: `http://127.0.0.1:${STUB_LLM_PORT}/v1`,
		RYU_DEFAULT_LLM_MODEL: "loop-stub",
		RYU_DEFAULT_LLM_API_KEY: "loop-stub-key",
	});
	// Agents that Core starts through npx get a home and an npm cache of this
	// run only, so a run behaves as on a new machine and never reads or damages
	// the caller's own cache (Core passes HOME to agents, not npm_config_cache).
	const runHome = join(dataDir, "..", "home");
	mkdirSync(runHome, { recursive: true });
	env.npm_config_cache = join(runHome, ".npm");
	if (!IS_WIN) {
		env.HOME = runHome;
	}
	if (token) {
		env.RYU_TOKEN = token;
	}
	for (const [key, value] of Object.entries(extra)) {
		if (value === undefined || value === null) {
			delete env[key];
		} else {
			env[key] = value;
		}
	}
	return env;
}

/** Ports from `ports` that something already listens on. */
export async function busyPorts(ports) {
	const busy = [];
	for (const port of ports) {
		const open = await new Promise((resolveProbe) => {
			const socket = net.connect({ host: "127.0.0.1", port });
			const done = (value) => {
				socket.destroy();
				resolveProbe(value);
			};
			socket.setTimeout(800, () => done(false));
			socket.once("connect", () => done(true));
			socket.once("error", () => done(false));
		});
		if (open) {
			busy.push(port);
		}
	}
	return busy;
}

/** Where `bun` is on PATH, read from the folders (starts no program). */
export function findOnPath(name) {
	const names = IS_WIN ? [`${name}.exe`, `${name}.cmd`] : [name];
	for (const dir of (process.env.PATH ?? "").split(delimiter)) {
		for (const file of names) {
			if (dir && existsSync(join(dir, file))) {
				return join(dir, file);
			}
		}
	}
	return null;
}

/** Start a program with its output in `logFile`. Own process group on POSIX. */
export function startLogged(command, args, { env, cwd, logFile, hide = true }) {
	const fd = openSync(logFile, "a");
	const child = spawn(command, args, {
		env,
		cwd,
		stdio: ["ignore", fd, fd],
		detached: !IS_WIN,
		// A window app must not get SW_HIDE, or its window never shows.
		windowsHide: hide,
	});
	child.exitInfo = null;
	child.once("exit", (code, signal) => {
		child.exitInfo = { code, signal, at: new Date().toISOString() };
	});
	child.once("error", (error) => {
		child.exitInfo = { error: String(error.message) };
	});
	return child;
}

export function isAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/** Stop a process this test started, and its children, by process id only. */
export async function stopTree(child) {
	if (!child?.pid || child.exitInfo) {
		return;
	}
	if (IS_WIN) {
		spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
			stdio: "ignore",
			windowsHide: true,
			timeout: 180_000,
		});
	} else {
		try {
			process.kill(-child.pid, "SIGTERM");
		} catch {}
		for (let waited = 0; waited < 10_000 && isAlive(child.pid); waited += 500) {
			await sleep(500);
		}
		try {
			process.kill(-child.pid, "SIGKILL");
		} catch {}
	}
}

export async function httpJson(url, { method = "GET", token, body, timeoutMs = 15_000 } = {}) {
	const headers = { accept: "application/json" };
	if (token) {
		headers.authorization = `Bearer ${token}`;
	}
	if (body !== undefined) {
		headers["content-type"] = "application/json";
	}
	const response = await fetch(url, {
		method,
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: AbortSignal.timeout(timeoutMs),
	});
	const text = await response.text();
	let json = null;
	try {
		json = JSON.parse(text);
	} catch {}
	return { status: response.status, text, json };
}

const TEXT_KEYS = ["delta", "textDelta", "text", "content"];

/** Read an SSE stream; returns the raw bytes and the text deltas joined. */
export async function streamText(url, { token, body, timeoutMs, until }) {
	const response = await fetch(url, {
		method: "POST",
		headers: {
			accept: "text/event-stream",
			authorization: `Bearer ${token}`,
			"content-type": "application/json",
		},
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(timeoutMs),
	});
	let raw = "";
	let text = "";
	let pending = "";
	const decoder = new TextDecoder();
	try {
		for await (const chunk of response.body ?? []) {
			const piece = decoder.decode(chunk, { stream: true });
			raw += piece;
			pending += piece;
			const lines = pending.split("\n");
			pending = lines.pop() ?? "";
			for (const line of lines) {
				text += textOfEvent(line);
			}
			if (until?.(raw, text)) {
				break;
			}
		}
	} catch (error) {
		raw += `\n[stream ended: ${String(error?.message ?? error)}]`;
	}
	return { status: response.status, raw, text };
}

function textOfEvent(line) {
	if (!line.startsWith("data:")) {
		return "";
	}
	try {
		const event = JSON.parse(line.slice(5).trim());
		for (const key of TEXT_KEYS) {
			if (typeof event?.[key] === "string") {
				return event[key];
			}
		}
		const choice = event?.choices?.[0]?.delta?.content;
		return typeof choice === "string" ? choice : "";
	} catch {
		return "";
	}
}

/** Screenshots are off unless the caller passes `--shots on`. */
export function shotsOn(value) {
	return value === "on";
}

const SHOT_TIMEOUT_MS = 180_000;
// The app's own window only: the top-level window of the process (or of one of
// its direct children), drawn with PrintWindow so other windows never show.
const WINDOWS_SHOT = [
	"$ErrorActionPreference='Stop'",
	"Add-Type -AssemblyName System.Drawing",
	"Add-Type -Namespace LoopShot -Name W -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool GetWindowRect(IntPtr h, out RECT r); [DllImport(\"user32.dll\")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f); public struct RECT { public int L, T, R, B; }'",
	"$ids=@([int]$env:LOOP_SHOT_PID)+@(Get-CimInstance Win32_Process -Filter \"ParentProcessId=$env:LOOP_SHOT_PID\" | ForEach-Object { [int]$_.ProcessId })",
	"$h=$ids | ForEach-Object { (Get-Process -Id $_ -ErrorAction SilentlyContinue).MainWindowHandle } | Where-Object { $_ -ne [IntPtr]::Zero } | Select-Object -First 1",
	"if (-not $h) { throw 'no window for the app process' }",
	"$r=New-Object LoopShot.W+RECT",
	"[void][LoopShot.W]::GetWindowRect($h,[ref]$r)",
	"$w=$r.R-$r.L; $t=$r.B-$r.T",
	"if ($w -le 0 -or $t -le 0) { throw 'the app window has no size (minimised?)' }",
	"$i=New-Object System.Drawing.Bitmap $w,$t",
	"$g=[System.Drawing.Graphics]::FromImage($i)",
	"$dc=$g.GetHdc(); [void][LoopShot.W]::PrintWindow($h,$dc,2); $g.ReleaseHdc($dc)",
	"$i.Save($env:LOOP_SHOT_FILE,[System.Drawing.Imaging.ImageFormat]::Png)",
].join(";");

function runShot(command, args, env = process.env) {
	return spawnSync(command, args, {
		env,
		timeout: SHOT_TIMEOUT_MS,
		windowsHide: true,
		encoding: "utf8",
	});
}

function failed(result) {
	return result.error || result.status !== 0;
}

function reasonOf(result) {
	const reason = result.error?.message || result.stderr || `exit ${result.status}`;
	return String(reason).trim().slice(0, 300);
}

/** Bounds "x,y,w,h" of the front window of the process, via System Events. */
function macWindowBounds(pid) {
	const script = [
		`tell application "System Events" to tell (first process whose unix id is ${pid})`,
		"set frontmost to true",
		"set {x, y} to position of window 1",
		"set {w, h} to size of window 1",
		'return (x as text) & "," & (y as text) & "," & (w as text) & "," & (h as text)',
		"end tell",
	];
	const result = runShot("osascript", script.flatMap((line) => ["-e", line]));
	return failed(result) ? { ok: false, reason: reasonOf(result) } : { ok: true, bounds: result.stdout.trim() };
}

/**
 * Save a screenshot of the app's own window (process `pid`), never of the
 * whole screen. Never throws; returns { ok, reason }.
 */
export function takeWindowShot(file, pid) {
	if (!pid) {
		return { ok: false, reason: "no app window in this run (Core API only)" };
	}
	let result;
	if (IS_WIN) {
		result = runShot("powershell", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_SHOT], {
			...process.env,
			LOOP_SHOT_FILE: file,
			LOOP_SHOT_PID: String(pid),
		});
	} else if (process.platform === "darwin") {
		const window = macWindowBounds(pid);
		if (!window.ok) {
			return { ok: false, reason: `no window for the app process: ${window.reason}` };
		}
		result = runShot("screencapture", ["-x", "-R", window.bounds, file]);
	} else if (process.env.DISPLAY) {
		const search = runShot("xdotool", ["search", "--onlyvisible", "--pid", String(pid)]);
		const windowId = failed(search) ? "" : search.stdout.trim().split("\n")[0];
		if (!windowId) {
			return { ok: false, reason: `no window for the app process (xdotool: ${reasonOf(search)})` };
		}
		result = runShot("import", ["-window", windowId, file]);
	} else {
		return { ok: false, reason: "no DISPLAY (run under xvfb-run)" };
	}
	if (failed(result) || !existsSync(file)) {
		return { ok: false, reason: reasonOf(result) };
	}
	return { ok: true };
}

/**
 * Records steps. Each step gets an evidence file `steps/NN-name.json`. With
 * shots on, it also gets `shots/NN-name.png` of the app window whose process id
 * `windowPid()` returns (nothing else on the screen is captured). A failed step
 * is recorded and the next step still runs.
 */
export function createRecorder(out, { shots = false, windowPid = () => null, secrets = [] } = {}) {
	mkdirSync(join(out, "steps"), { recursive: true });
	if (shots) {
		mkdirSync(join(out, "shots"), { recursive: true });
	}
	const steps = [];
	async function step(name, fn) {
		const id = `${String(steps.length + 1).padStart(2, "0")}-${name}`;
		const started = Date.now();
		const evidence = [];
		const record = { name, ok: false, started_at: new Date(started).toISOString() };
		try {
			record.detail = await fn((entry) => evidence.push(entry));
			record.ok = true;
		} catch (error) {
			record.error = String(error?.message ?? error);
		}
		record.ms = Date.now() - started;
		if (shots) {
			const shot = takeWindowShot(join(out, "shots", `${id}.png`), windowPid());
			record.shot = shot.ok ? `shots/${id}.png` : null;
			if (!shot.ok) {
				record.shot_error = shot.reason;
			}
		}
		const file = join(out, "steps", `${id}.json`);
		writeFileSync(file, redact(JSON.stringify({ ...record, evidence }, null, 2), secrets));
		steps.push(record);
		const tail = record.error ? ` - ${record.error}` : "";
		log(`${record.ok ? "PASS" : "FAIL"} ${name} (${record.ms} ms)${tail}`);
		return record.ok;
	}
	return { step, steps };
}
