// `ryu migrate` and the frameworks Mastra and LangChain (LangGraph included).
// They are frameworks, not import sources: an app built on one keeps its code
// and talks to Ryu through `@ryuhq/sdk/mastra` or `@ryuhq/sdk/langchain`.
// Core is faked through `CoreApi.call`, so nothing touches a node.

import { expect, test } from "bun:test";
import { runCli } from "../cli/dispatch.ts";
import { migrateCommand, parseMigrateArgs } from "../cli/migrate.ts";
import type { CliIO, CoreApi } from "../cli/types.ts";

function makeIo() {
	let out = "";
	let err = "";
	const io: CliIO = {
		out: (chunk) => {
			out += chunk;
		},
		err: (chunk) => {
			err += chunk;
		},
	};
	return { err: () => err, io, out: () => out };
}

function stubApi(call: CoreApi["call"]): CoreApi {
	const notCalled = () => Promise.reject(new Error("unexpected Core API call"));
	return {
		call,
		disableApp: notCalled,
		enableApp: notCalled,
		fetchApps: notCalled,
		fetchAppsCatalog: notCalled,
		installApp: notCalled,
		uninstallApp: notCalled,
		execAppCommand: notCalled,
		streamChat: notCalled,
	};
}

/** A Mastra project as a Core from before this change still scans it. */
const olderCoreMastraScan = {
	root: "/home/sam/code/weather-app",
	source: "mastra",
	items: [
		{
			kind: "instructions",
			id: "instructions/AGENTS.md",
			title: "Instructions AGENTS.md",
		},
		{
			kind: "agent",
			id: "agent/src/mastra/agents/index.ts#0",
			title: "Mastra agent 'Weather Agent'",
		},
		{ kind: "skill", id: "skill/skills/deploy", title: "Skill 'deploy'" },
	],
	warnings: [
		"Tools, workflows, and graphs in Mastra code are not converted. Expose existing tools to Ryu through an MCP server, or point the project's model client at Ryu Gateway's OpenAI-compatible endpoint to keep running it unchanged.",
		"The Mastra .env file holds 1 credential (OPENAI_API_KEY). Credentials are never imported by a scan; move it into the Secret Vault with `ryu migrate /home/sam/code/weather-app --secrets` or `ryu secrets import`.",
		"The file setup.sh is a first-run script and is not imported.",
	],
};

for (const name of ["mastra", "langchain", "langgraph", "Mastra"]) {
	test(`migrate ${name} is no source: it names the SDK adapters and exits 1`, async () => {
		const cap = makeIo();
		const calls: string[] = [];
		const code = await runCli(["migrate", name, "--dry-run"], {
			io: cap.io,
			api: stubApi((_target, path) => {
				calls.push(path);
				return Promise.reject(new Error("unexpected Core API call"));
			}),
		});
		expect(code).toBe(1);
		expect(calls).toEqual([]);
		expect(cap.err()).toContain(
			"Mastra and LangChain are frameworks, not import sources."
		);
		expect(cap.err()).toContain("@ryuhq/sdk/mastra or @ryuhq/sdk/langchain");
		expect(cap.err()).toContain(
			"https://docs.ryuhq.com/docs/start-here/migration/from-other-agents#mastra-and-langchain"
		);
	});
}

test("a folder path that only contains a framework name is still a folder", () => {
	expect(parseMigrateArgs(["./mastra"]).path).toBe("./mastra");
	expect(parseMigrateArgs(["/code/langchain-app"]).path).toBe(
		"/code/langchain-app"
	);
});

test("usage and summary list neither framework", () => {
	for (const text of [migrateCommand.usage, migrateCommand.summary]) {
		expect(text).not.toMatch(/mastra|langchain|langgraph/i);
	}
});

test("a project an older Core reports as mastra migrates as a plain folder", async () => {
	const cap = makeIo();
	const code = await runCli(
		["migrate", "/home/sam/code/weather-app", "--dry-run"],
		{ io: cap.io, api: stubApi(() => Promise.resolve(olderCoreMastraScan)) }
	);
	expect(code).toBe(0);
	const out = cap.out();
	expect(out).toContain(
		"Found a local folder setup at /home/sam/code/weather-app"
	);
	expect(out).toContain("Instructions AGENTS.md");
	expect(out).toContain("Skill 'deploy'");
	expect(out).toContain("! The file setup.sh is a first-run script");
	expect(out).not.toMatch(/Mastra|LangChain/);
	expect(out).toContain("2 items would be imported");
});

test("with no source, a framework project in the working folder is not offered", async () => {
	const cap = makeIo();
	const code = await runCli(["migrate"], {
		io: cap.io,
		api: stubApi((_target, _path, options) => {
			const path = (options?.body as { path?: string }).path ?? "";
			return path.startsWith("~")
				? Promise.reject(new Error(`cannot resolve folder ${path}`))
				: Promise.resolve(olderCoreMastraScan);
		}),
	});
	expect(code).toBe(0);
	expect(cap.out()).toContain(
		"No OpenClaw or Hermes home, and no other setup to migrate in"
	);
	expect(cap.out()).not.toMatch(/mastra|langchain/i);
});
