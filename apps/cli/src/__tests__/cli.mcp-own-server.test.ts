// Dispatch tests for `ryu-cli mcp` with a server of the user's own
// (`add --name … --command …|--url …`, `servers`, `tools`, `rm`) and for the
// confirmation before Core is told to start a program. The catalog forms
// (`mcp`, `mcp add <id>`) stay covered in cli.dispatch-routes.test.ts.

import { expect, test } from "bun:test";
import { runCli } from "../cli/dispatch.ts";
import { MCP_USAGE, mcpCommand } from "../cli/mcpCommands.ts";
import type { CoreApi } from "../cli/types.ts";
import { makeIo, stubApi } from "./cli-dispatch-fixtures.ts";

type CoreCall = NonNullable<CoreApi["call"]>;
type CallOptions = NonNullable<Parameters<CoreCall>[2]>;
interface Recorded {
	body?: CallOptions["body"];
	method?: CallOptions["method"];
	path: string;
}

async function runMcp(
	argv: string[],
	{
		answer = null,
		env = {},
		reply = { ok: true },
	}: {
		answer?: string | null;
		env?: Record<string, string>;
		reply?: Awaited<ReturnType<CoreCall>>;
	} = {}
) {
	const calls: Recorded[] = [];
	const questions: string[] = [];
	const cap = makeIo();
	const code = await runCli(argv, {
		env,
		io: cap.io,
		promptLine: (question) => {
			questions.push(question);
			return Promise.resolve(answer);
		},
		api: stubApi({
			call: (_target, path, options) => {
				calls.push({ body: options?.body, method: options?.method, path });
				return Promise.resolve(reply);
			},
		}),
	});
	return { calls, code, err: cap.err(), out: cap.out(), questions };
}

const addFiles = [
	"mcp",
	"add",
	"--name",
	"files",
	"--command",
	"npx",
	"--arg",
	"-y",
	"--arg",
	"@modelcontextprotocol/server-filesystem",
	"--env",
	"API_KEY=s3cret-value",
];

test("mcp add --command asks first, then posts the stdio server", async () => {
	const run = await runMcp(addFiles, { answer: "y" });
	expect(run.code).toBe(0);
	expect(run.questions).toHaveLength(1);
	expect(run.err).toContain("npx -y @modelcontextprotocol/server-filesystem");
	expect(run.err).toContain("API_KEY");
	expect(run.calls).toEqual([
		{
			body: {
				name: "files",
				command: "npx",
				args: ["-y", "@modelcontextprotocol/server-filesystem"],
				env: { API_KEY: "s3cret-value" },
			},
			method: "POST",
			path: "/api/mcp/servers",
		},
	]);
	expect(run.out).toContain("files");
});

test("the CLI never prints an environment value", async () => {
	const run = await runMcp(addFiles, { answer: "yes" });
	expect(run.code).toBe(0);
	expect(`${run.out}${run.err}`).not.toContain("s3cret-value");
});

test("mcp add --command does nothing when the answer is no", async () => {
	const run = await runMcp(addFiles, { answer: "n" });
	expect(run.code).toBe(1);
	expect(run.calls).toEqual([]);
});

test("mcp add --command refuses without a terminal unless --yes is given", async () => {
	const refused = await runMcp(addFiles, { answer: null });
	expect(refused.code).toBe(2);
	expect(refused.calls).toEqual([]);
	expect(refused.err).toContain("--yes");

	const skipped = await runMcp([...addFiles, "--yes"], { answer: null });
	expect(skipped.code).toBe(0);
	expect(skipped.questions).toEqual([]);
	expect(skipped.calls).toHaveLength(1);
});

test("--env KEY takes the value from the CLI's environment", async () => {
	const run = await runMcp(
		[
			"mcp",
			"add",
			"--name",
			"gh",
			"--command",
			"gh-mcp",
			"--env",
			"GH_TOKEN",
			"-y",
		],
		{ env: { GH_TOKEN: "from-env" } }
	);
	expect(run.code).toBe(0);
	expect(run.calls[0]?.body).toEqual({
		name: "gh",
		command: "gh-mcp",
		args: [],
		env: { GH_TOKEN: "from-env" },
	});

	const missing = await runMcp([
		"mcp",
		"add",
		"--name",
		"gh",
		"--command",
		"gh-mcp",
		"--env",
		"GH_TOKEN",
		"-y",
	]);
	expect(missing.code).toBe(2);
	expect(missing.calls).toEqual([]);
});

test("mcp add --url posts a remote server without a prompt", async () => {
	const run = await runMcp(
		[
			"mcp",
			"add",
			"--name",
			"remote",
			"--url",
			"https://mcp.example.com/mcp",
			"--description",
			"My server",
			"--json",
		],
		{ reply: { ok: true, server: { name: "remote" } } }
	);
	expect(run.code).toBe(0);
	expect(run.questions).toEqual([]);
	expect(run.calls).toEqual([
		{
			body: {
				name: "remote",
				url: "https://mcp.example.com/mcp",
				description: "My server",
			},
			method: "POST",
			path: "/api/mcp/servers",
		},
	]);
	expect(JSON.parse(run.out)).toEqual({ ok: true, server: { name: "remote" } });
});

test("mcp add refuses a malformed server without calling Core", async () => {
	for (const argv of [
		["mcp", "add", "--name", "x"],
		["mcp", "add", "--command", "npx", "--yes"],
		["mcp", "add", "--name", "x", "--command", "a", "--url", "https://e.x"],
		["mcp", "add", "--name", "x", "--url", "https://e.x", "--arg", "a"],
		["mcp", "add", "extra", "--name", "x", "--url", "https://e.x"],
		["mcp", "add", "--name", "x", "--command", "a", "--env", "=v", "--yes"],
		["mcp", "add", "--name", "x", "--command", "a", "--bogus", "--yes"],
	]) {
		const run = await runMcp(argv, { answer: "y" });
		expect(run.code).toBe(2);
		expect(run.calls).toEqual([]);
	}
});

test("mcp add <registry id> still installs from the catalog", async () => {
	const run = await runMcp(["mcp", "add", "github"]);
	expect(run.code).toBe(0);
	expect(run.questions).toEqual([]);
	expect(run.calls).toEqual([
		{
			body: { id: "github" },
			method: "POST",
			path: "/api/mcp/catalog/install",
		},
	]);
});

test("mcp servers lists the registered servers", async () => {
	const run = await runMcp(["mcp", "servers"], {
		reply: {
			servers: [
				{ name: "files", command: "npx", transport: "stdio", enabled: true },
			],
		},
	});
	expect(run.code).toBe(0);
	expect(run.calls).toEqual([
		{ body: undefined, method: "GET", path: "/api/mcp/servers" },
	]);
	expect(run.out).toContain("files");
	expect(run.out).toContain("npx");
});

test("mcp tools lists tools, narrowed by --server and --agent", async () => {
	const reply = {
		tools: [
			{ id: "files.read", name: "read", server: "files", description: "Read" },
			{ id: "web.get", name: "get", server: "web", description: "Fetch" },
		],
	};
	const run = await runMcp(
		["mcp", "tools", "--server", "files", "--agent", "agent 7", "--json"],
		{ reply }
	);
	expect(run.code).toBe(0);
	expect(run.calls).toEqual([
		{ body: undefined, method: "GET", path: "/api/mcp/tools?agent=agent%207" },
	]);
	expect(JSON.parse(run.out)).toEqual({ tools: [reply.tools[0]] });

	const text = await runMcp(["mcp", "tools"], { reply });
	expect(text.calls[0]?.path).toBe("/api/mcp/tools");
	expect(text.out).toContain("files.read");
	expect(text.out).toContain("web.get");
});

test("the mcp command names every form of its own server in its usage", () => {
	expect(mcpCommand.name).toBe("mcp");
	for (const form of ["add --name <name>", "servers", "tools", "rm <name>"]) {
		expect(MCP_USAGE).toContain(form);
	}
});

test("mcp rm DELETEs the named server", async () => {
	const run = await runMcp(["mcp", "rm", "io.github/files"]);
	expect(run.code).toBe(0);
	expect(run.calls).toEqual([
		{
			body: undefined,
			method: "DELETE",
			path: "/api/mcp/servers/io.github%2Ffiles",
		},
	]);
	const missing = await runMcp(["mcp", "rm"]);
	expect(missing.code).toBe(2);
	expect(missing.calls).toEqual([]);
});
