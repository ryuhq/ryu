// apps/desktop/src/lib/api/import-framework-scan.test.ts
//
// Mastra and LangChain are frameworks, not import sources. A Core from before
// that change still reports a framework project as `mastra` or `langchain`,
// with agents read out of its source code and framework warnings. Desktop
// shows such a folder as a plain folder: no source name, no code agent, and
// every other item and warning kept. Saved Agent Sync profiles with one of the
// two providers stay readable as `other`.

import { describe, expect, test } from "bun:test";
import {
	listAgentSyncProfiles,
	SYNC_PROVIDERS,
	scanAgentSyncRoot,
} from "./agent-sync.ts";
import { scanResultFromWire } from "./import.ts";
import { asPlainFolderParts } from "./import-framework-scan.ts";

const CODE_AGENT = {
	id: "agent/src/mastra/agents/index.ts#0",
	kind: "agent",
	title: "Mastra agent 'Weather Agent'",
};
const PLAIN_AGENT = {
	id: "agent/.claude/agents/reviewer.md",
	kind: "agent",
	title: "Agent 'reviewer'",
};
const INSTRUCTIONS = {
	id: "instructions/AGENTS.md",
	kind: "instructions",
	title: "Instructions AGENTS.md",
};
const SKILL = { id: "skill/deploy", kind: "skill", title: "Skill 'deploy'" };
const FRAMEWORK_WARNINGS = [
	"One agent whose instructions are built at runtime was not imported (src/a.ts: agent 'x'); copy its prompt into a Ryu agent manually.",
	"2 agents whose instructions are built at runtime were not imported (src/a.ts: a; src/b.ts: b); copy their prompts into a Ryu agent manually.",
	"Tools, workflows, and graphs in Mastra code are not converted. Expose existing tools to Ryu through an MCP server, or point the project's model client at Ryu Gateway's OpenAI-compatible endpoint to keep running it unchanged.",
	"The LangChain .env file holds 2 credentials (A_KEY, B_TOKEN). Credentials are never imported by a scan; move them into the Secret Vault with `ryu migrate /p --secrets` or `ryu secrets import`.",
];
const OTHER_WARNING =
	"The file setup.sh is a first-run script and is not imported.";

describe("a framework project scan reads as a plain folder", () => {
	test("code agents and framework warnings go, everything else stays", () => {
		const plain = asPlainFolderParts({
			items: [INSTRUCTIONS, CODE_AGENT, PLAIN_AGENT, SKILL],
			notices: [...FRAMEWORK_WARNINGS, OTHER_WARNING].map((message) => ({
				message,
			})),
			warnings: [...FRAMEWORK_WARNINGS, OTHER_WARNING],
		});
		expect(plain.items).toEqual([INSTRUCTIONS, PLAIN_AGENT, SKILL]);
		expect(plain.warnings).toEqual([OTHER_WARNING]);
		expect(plain.notices).toEqual([{ message: OTHER_WARNING }]);
	});

	for (const source of ["mastra", "langchain"]) {
		test(`an import scan with source ${source} has no source and no code agent`, () => {
			const scan = scanResultFromWire(
				{
					items: [INSTRUCTIONS, CODE_AGENT, SKILL] as never,
					root: "/home/u/app",
					source,
					warnings: [...FRAMEWORK_WARNINGS, OTHER_WARNING],
				},
				"/home/u/app"
			);
			expect(scan.source).toBeUndefined();
			expect(scan.items.map((item) => item.id)).toEqual([
				INSTRUCTIONS.id,
				SKILL.id,
			]);
			expect(scan.warnings).toEqual([OTHER_WARNING]);
			expect(scan.warningNotices?.map((notice) => notice.message)).toEqual([
				OTHER_WARNING,
			]);
		});
	}

	test("a scan of any other source is left exactly as Core sent it", () => {
		const scan = scanResultFromWire(
			{
				items: [CODE_AGENT, SKILL] as never,
				root: "/home/u/.openclaw",
				source: "openclaw",
				warnings: [FRAMEWORK_WARNINGS[2] ?? ""],
			},
			""
		);
		expect(scan.source).toBe("openclaw");
		expect(scan.items).toHaveLength(2);
		expect(scan.warnings).toHaveLength(1);
	});
});

async function withNode<T>(
	routes: Record<string, unknown>,
	run: (target: { token: string; url: string }) => Promise<T>
): Promise<T> {
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const body = routes[new URL(request.url).pathname];
			return body === undefined
				? Response.json({ error: "not found" }, { status: 404 })
				: Response.json(body);
		},
	});
	try {
		return await run({ url: server.url.origin, token: "fixture" });
	} finally {
		server.stop(true);
	}
}

function profile(provider: string): Record<string, unknown> {
	return {
		conflictCount: 0,
		exportEnabled: true,
		id: `profile-${provider}`,
		importEnabled: true,
		lastOperationId: null,
		provider,
		root: `/code/${provider}-app`,
		status: "ready",
		updatedAt: 1_700_000_000,
	};
}

describe("Agent Sync reads a stored framework provider as a plain folder", () => {
	test("neither framework is a provider Desktop offers", () => {
		expect(SYNC_PROVIDERS as readonly string[]).not.toContain("mastra");
		expect(SYNC_PROVIDERS as readonly string[]).not.toContain("langchain");
	});

	test("a saved mastra or langchain profile lists as other", async () => {
		await withNode(
			{
				"/api/agent-sync/profiles": {
					profiles: [profile("mastra"), profile("langchain"), profile("muse")],
				},
			},
			async (target) => {
				const { profiles } = await listAgentSyncProfiles(target);
				expect(profiles.map((p) => [p.id, p.provider])).toEqual([
					["profile-mastra", "other"],
					["profile-langchain", "other"],
					["profile-muse", "muse"],
				]);
			}
		);
	});

	test("a langchain scan reads as other without code agents", async () => {
		await withNode(
			{
				"/api/agent-sync/scan": {
					agentId: null,
					capabilities: {
						acpLoadResume: null,
						nativeConversationExport: false,
						nativeThreads: false,
						note: null,
						portableBundle: true,
						setupImport: true,
					},
					items: [CODE_AGENT, SKILL],
					provider: "langchain",
					root: "/code/graph-app",
					threads: [],
					warnings: [...FRAMEWORK_WARNINGS, OTHER_WARNING],
				},
			},
			async (target) => {
				const scan = await scanAgentSyncRoot(target, "/code/graph-app");
				expect(scan.provider).toBe("other");
				expect(scan.items.map((item) => item.id)).toEqual([SKILL.id]);
				expect(scan.warnings).toEqual([OTHER_WARNING]);
			}
		);
	});
});
