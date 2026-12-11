// Source, item-kind, and Core import-API schemas for `ryu migrate`.

import { z } from "zod";
import { type LocalizedText, localize } from "./localizedText.ts";

export interface SourceSpec {
	/** Folders tried in order when no path is given (`~` expands on the node). */
	defaults: readonly string[];
	label: string;
	/** Shown (in the CLI locale) when no default exists and no path was given. */
	needsPath?: LocalizedText;
}

export const SOURCES = {
	openclaw: {
		label: "OpenClaw",
		defaults: ["~/.openclaw", "~/.clawdbot", "~/.moltbot"],
	},
	// `~/AppData/Local/hermes` is the Hermes home on Windows.
	hermes: {
		label: "Hermes",
		defaults: ["~/.hermes", "~/AppData/Local/hermes"],
	},
	// OpenBot's app data folder (it holds `openbot.db`) on Windows, then on
	// macOS, then on Linux.
	openbot: {
		label: "OpenBot",
		defaults: [
			"~/AppData/Roaming/OpenBot",
			"~/Library/Application Support/OpenBot",
			"~/.config/OpenBot",
		],
	},
	chatgpt: {
		label: "ChatGPT",
		defaults: [],
		needsPath: localize(
			"Export your data from ChatGPT (Settings → Data controls → Export data), unzip the download, and pass the folder that holds conversations.json."
		),
	},
	claude: {
		label: "Claude",
		defaults: [],
		needsPath: localize(
			"Export your data from Claude (Settings → Privacy → Export data), unzip the download, and pass the folder that holds conversations.json."
		),
	},
	muse: {
		label: "Muse",
		defaults: [],
		needsPath: localize(
			"Download your Muse data (Settings → Data controls → Download your Muse data), extract it, and pass the folder that holds SOUL.md and MEMORY.md."
		),
	},
	dots: {
		label: "Dots",
		defaults: [],
		needsPath: localize(
			"OpenAI Dots has no setup export. Save the dot's instructions as SOUL.md (add IDENTITY.md with `Name: <name>` to keep its name) and anything you want it to remember as MEMORY.md in one folder, then pass that folder."
		),
	},
} as const satisfies Record<string, SourceSpec>;

export type SourceId = keyof typeof SOURCES;

export const sourceIdSchema = z.enum([
	"openclaw",
	"hermes",
	"openbot",
	"chatgpt",
	"claude",
	"muse",
	"dots",
]);

/** Core reports a Claude data export as `claude-ai`; the CLI says `claude`. */
export const CORE_SOURCE_IDS = new Map<SourceId, string>([
	["claude", "claude-ai"],
	["dots", "persona"],
]);

/**
 * Mastra and LangChain (LangGraph included) are frameworks, not sources: an
 * app built on one keeps its code and talks to Ryu through the SDK adapters.
 * `ryu migrate` names these words only to say so.
 */
export const FRAMEWORK_NAMES: ReadonlySet<string> = new Set([
	"mastra",
	"langchain",
	"langgraph",
]);

/** Docs section that links the SDK switch pages for both frameworks. */
export const FRAMEWORK_DOCS_PATH =
	"https://docs.ryuhq.com/docs/start-here/migration/from-other-agents#mastra-and-langchain";

/** Accept a few common spellings of each source. */
export const SOURCE_ALIASES = new Map<string, SourceId>([
	["claw", "openclaw"],
	["clawdbot", "openclaw"],
	["moltbot", "openclaw"],
	["hermes-agent", "hermes"],
	["open-bot", "openbot"],
	["dot", "dots"],
	["openai-dots", "dots"],
	["meta-muse", "muse"],
	["openai", "chatgpt"],
	["claude.ai", "claude"],
	["claude-ai", "claude"],
	["anthropic", "claude"],
]);

export const ITEM_KINDS = [
	"conversations",
	"agent",
	"instructions",
	"skill",
	"mcp_server",
	"memory",
	"plugin",
	"slash_command",
] as const;
export const itemKindSchema = z.enum(ITEM_KINDS);
export type ItemKind = z.infer<typeof itemKindSchema>;

export const KIND_LABELS: Record<ItemKind, string> = {
	conversations: "Chats and projects",
	agent: "Agents",
	instructions: "Instructions",
	skill: "Skills",
	mcp_server: "MCP servers",
	memory: "Memory",
	plugin: "Plugins (installed disabled)",
	slash_command: "Slash commands",
};

export const scanItemSchema = z.object({
	already_exists: z.boolean().optional(),
	detail: z.string().optional(),
	id: z.string(),
	kind: z.string(),
	title: z.string(),
});
export type ScanItem = z.infer<typeof scanItemSchema>;

export const scanSchema = z.object({
	items: z.array(scanItemSchema).default([]),
	root: z.string(),
	source: z.string().nullish(),
	warnings: z.array(z.string()).default([]),
});
export type Scan = z.infer<typeof scanSchema>;

export const outcomeSchema = z.object({
	detail: z.string().nullish(),
	id: z.string(),
	kind: z.string(),
	status: z.string(),
	title: z.string(),
});
export type Outcome = z.infer<typeof outcomeSchema>;

export const runSchema = z.object({
	results: z.array(outcomeSchema).default([]),
	root: z.string().optional(),
});

/** An agent Core read out of a source file: `agent/<file>#<n>`. */
const CODE_AGENT_ID = /^agent\/.+#\d+$/;

/** English scan warnings only a framework project produces. */
const FRAMEWORK_WARNINGS: readonly RegExp[] = [
	/^One agent whose instructions are built at runtime was not imported /,
	/^\d+ agents whose instructions are built at runtime were not imported /,
	/^Tools, workflows, and graphs in (Mastra|LangChain) code are not converted\./,
	/^The (Mastra|LangChain) \.env file holds /,
];

/**
 * A Core from before Mastra and LangChain stopped being import sources still
 * reports such a project as `mastra` or `langchain`, with agents read out of
 * its source code. `ryu migrate` treats it as any plain project folder: no
 * source name, no code agent, no framework warning.
 */
export function asPlainFolderScan(scan: Scan): Scan {
	if (!(scan.source && FRAMEWORK_NAMES.has(scan.source))) {
		return scan;
	}
	return {
		...scan,
		items: scan.items.filter(
			(item) => !(item.kind === "agent" && CODE_AGENT_ID.test(item.id))
		),
		source: null,
		warnings: scan.warnings.filter(
			(warning) => !FRAMEWORK_WARNINGS.some((pattern) => pattern.test(warning))
		),
	};
}
