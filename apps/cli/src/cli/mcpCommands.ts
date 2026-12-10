// `ryu-cli mcp` - the MCP catalog (`list`, `add <registry id>`, kept in
// builtins/catalog.ts) plus a server of the user's own on Core's
// `/api/mcp/servers` routes: `add --name … --command …|--url …`, `servers`,
// `tools` and `rm`. Request and response shapes mirror
// packages/core-client/src/mcp.ts and apps/core/src/server/mcp_servers/.
//
// A server added with `--command` makes Core start that program, so `add`
// asks first, like `ryu-cli migrate` before an import: a yes/no question on
// the terminal, a refusal without one, and `--yes` to skip it. Environment
// values never appear in the CLI's output; `--env KEY` reads the value from
// the CLI's own environment so a secret stays out of shell history.

import { z } from "zod";
import { tf, tr } from "../i18n/translate.ts";
import { mcpCatalogCommand } from "./builtins/catalog.ts";
import { asRecord, callCore } from "./builtins/shared.ts";
import { type CommandFlags, parseCommandFlags } from "./commandFlags.ts";
import { LocalizedError, localize } from "./localizedText.ts";
import { formatTable, truncate } from "./output.ts";
import { type CliContext, type Command, UsageError } from "./types.ts";

export const MCP_USAGE =
	"ryu-cli mcp <list | add <id> | add --name <name> (--command <cmd> | --url <url>) | servers | tools | rm <name>> [--json]";
const ADD_USAGE =
	'ryu-cli mcp add --name <name> (--command <cmd> [--arg <arg>]… [--env KEY=VALUE|KEY]… | --url <url>) [--description "<text>"] [--yes]';
const TOOLS_USAGE = "ryu-cli mcp tools [--server <name>] [--agent <id>]";
const RM_USAGE = "ryu-cli mcp rm <name>";

const ALL_FLAGS = {
	lists: ["--arg", "--env"],
	switches: ["--yes", "-y"],
	values: ["--command", "--description", "--name", "--server", "--url"],
};

const serverListSchema = z.looseObject({
	servers: z
		.array(
			z.looseObject({
				command: z.string().nullish(),
				enabled: z.boolean().nullish(),
				name: z.string(),
				transport: z.string().nullish(),
				url: z.string().nullish(),
			})
		)
		.nullish(),
});
const toolListSchema = z.looseObject({
	tools: z
		.array(
			z.looseObject({
				description: z.string().nullish(),
				id: z.string(),
				server: z.string(),
			})
		)
		.nullish(),
});

function printJson(
	ctx: CliContext,
	value: Parameters<typeof JSON.stringify>[0]
) {
	ctx.io.out(`${JSON.stringify(value, null, 2)}\n`);
}

/** `--env KEY=VALUE`, or `--env KEY` to take the value from this shell. */
function envEntries(ctx: CliContext, raw: readonly string[]) {
	const env: Record<string, string> = {};
	for (const entry of raw) {
		const eq = entry.indexOf("=");
		const key = (eq === -1 ? entry : entry.slice(0, eq)).trim();
		if (!key) {
			throw new UsageError(localize("Usage: {usage}", { usage: ADD_USAGE }));
		}
		const value = eq === -1 ? ctx.env[key] : entry.slice(eq + 1);
		if (value === undefined) {
			throw new UsageError(
				localize(
					"{key} is not set in this shell. Set it first, or pass --env {key}=<value>.",
					{ key }
				)
			);
		}
		env[key] = value;
	}
	return env;
}

/** Ask before Core starts a program; false when the person says no. */
async function confirmProgram(
	ctx: CliContext,
	program: string,
	envKeys: string[]
): Promise<boolean> {
	ctx.io.err(
		`${tf("Core at {url} will start this program when the server is used: {program}", { program, url: ctx.target.url })}\n`
	);
	if (envKeys.length > 0) {
		ctx.io.err(
			`${tf("Environment variables passed to it: {names}", { names: envKeys.join(", ") })}\n`
		);
	}
	const answer = await ctx.promptLine(tr("Add this MCP server? [y/N] "));
	if (answer === null) {
		throw new UsageError(
			localize(
				"This server runs a program, so adding it needs a yes. Pass --yes to add it without a prompt."
			)
		);
	}
	return /^y(es)?$/i.test(answer.trim());
}

async function addOwnServer(
	ctx: CliContext,
	flags: CommandFlags
): Promise<number> {
	const name = flags.values.get("--name")?.trim();
	const command = flags.values.get("--command")?.trim();
	const url = flags.values.get("--url")?.trim();
	const args = flags.lists.get("--arg") ?? [];
	const rawEnv = flags.lists.get("--env") ?? [];
	const remoteWithProcessFlags =
		Boolean(url) && args.length + rawEnv.length > 0;
	if (
		!name ||
		Boolean(command) === Boolean(url) ||
		remoteWithProcessFlags ||
		flags.positional.length > 1
	) {
		throw new UsageError(localize("Usage: {usage}", { usage: ADD_USAGE }));
	}
	const env = envEntries(ctx, rawEnv);
	if (command && !flags.switches.has("--yes") && !flags.switches.has("-y")) {
		const program = [command, ...args].join(" ");
		if (!(await confirmProgram(ctx, program, Object.keys(env)))) {
			ctx.io.err(`${tr("Cancelled.")}\n`);
			return 1;
		}
	}
	const description = flags.values.get("--description");
	const result = await callCore(ctx, "/api/mcp/servers", {
		method: "POST",
		body: {
			name,
			...(command ? { command, args, env } : { url }),
			...(description ? { description } : {}),
		},
	});
	if (ctx.flags.json) {
		printJson(ctx, result);
		return 0;
	}
	ctx.io.out(
		`${tf("Added MCP server {name}.", { name })}\n${tf("List its tools with: ryu-cli mcp tools --server {name}", { name })}\n`
	);
	return 0;
}

async function listServers(ctx: CliContext): Promise<number> {
	const result = await callCore(ctx, "/api/mcp/servers", { method: "GET" });
	if (ctx.flags.json) {
		printJson(ctx, result);
		return 0;
	}
	const servers = serverListSchema.parse(result).servers ?? [];
	if (servers.length === 0) {
		ctx.io.out(`${tr("No MCP servers are registered.")}\n`);
		return 0;
	}
	const rows = servers.map((server) => [
		server.name,
		server.transport ?? "",
		truncate(server.url || server.command || "", 48),
		server.enabled === false ? tr("No") : tr("Yes"),
	]);
	ctx.io.out(
		`${formatTable(["NAME", "TRANSPORT", "COMMAND OR URL", "ENABLED"], rows)}\n`
	);
	return 0;
}

async function listTools(
	ctx: CliContext,
	flags: CommandFlags
): Promise<number> {
	if (flags.positional.length > 1) {
		throw new UsageError(localize("Usage: {usage}", { usage: TOOLS_USAGE }));
	}
	const agent = ctx.flags.agent?.trim();
	const path = agent
		? `/api/mcp/tools?agent=${encodeURIComponent(agent)}`
		: "/api/mcp/tools";
	const result = await callCore(ctx, path, { method: "GET" });
	const server = flags.values.get("--server")?.trim();
	const tools = (toolListSchema.parse(result).tools ?? []).filter(
		(tool) => !server || tool.server === server
	);
	if (ctx.flags.json) {
		printJson(ctx, server ? { tools } : result);
		return 0;
	}
	if (tools.length === 0) {
		ctx.io.out(`${tr("No MCP tools found.")}\n`);
		return 0;
	}
	const rows = tools.map((tool) => [
		tool.id,
		truncate(tool.description ?? "", 60),
	]);
	ctx.io.out(`${formatTable(["ID", "DESCRIPTION"], rows)}\n`);
	return 0;
}

async function removeServer(
	ctx: CliContext,
	flags: CommandFlags
): Promise<number> {
	const name = flags.positional[1]?.trim();
	if (!name || flags.positional.length > 2) {
		throw new UsageError(localize("Usage: {usage}", { usage: RM_USAGE }));
	}
	const result = await callCore(
		ctx,
		`/api/mcp/servers/${encodeURIComponent(name)}`,
		{ method: "DELETE" }
	);
	if (asRecord(result)?.ok === false) {
		throw new LocalizedError(
			localize("Core did not remove MCP server {name}.", { name })
		);
	}
	if (ctx.flags.json) {
		printJson(ctx, result);
		return 0;
	}
	ctx.io.out(`${tf("Removed MCP server {name}.", { name })}\n`);
	return 0;
}

function addsOwnServer(flags: CommandFlags): boolean {
	return ["--name", "--command", "--url"].some((flag) =>
		flags.values.has(flag)
	);
}

/** `ryu-cli mcp …` - the MCP catalog and the node's registered servers. */
export const mcpCommand: Command = {
	name: "mcp",
	summary: "Browse the MCP catalog, add your own MCP server, list its tools",
	usage: "ryu-cli mcp <list|add|servers|tools|rm> …",
	run: async (ctx) => {
		const flags = parseCommandFlags(ctx.rawArgs, ALL_FLAGS, MCP_USAGE);
		const sub = flags.positional[0] ?? "list";
		if (sub === "add" && addsOwnServer(flags)) {
			return await addOwnServer(ctx, flags);
		}
		if (sub === "servers") {
			return await listServers(ctx);
		}
		if (sub === "tools") {
			return await listTools(ctx, flags);
		}
		if (sub === "rm" || sub === "remove" || sub === "delete") {
			return await removeServer(ctx, flags);
		}
		return await mcpCatalogCommand.run(ctx);
	},
};
