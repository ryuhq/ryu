// Flag parsing for command groups with flags of their own (`ryu-cli routines`,
// `ryu-cli mcp add`). The global parser (dispatch.ts) ignores unknown `--flags`
// but leaves their VALUES behind as positional args, so these commands read
// `ctx.rawArgs` instead. A value flag always takes the next token, so
// `--arg -y` passes `-y` through; `--flag=value` works too.

import { localize } from "./localizedText.ts";
import { UsageError } from "./types.ts";

/** Global flags that take a value; skipped so their value is not positional. */
const GLOBAL_VALUE_FLAGS = new Set([
	"--agent",
	"--ca-cert",
	"--file",
	"--kind",
	"--node",
	"--template",
	"-f",
]);
/** Global switches; the global parser already read them into ctx.flags. */
const GLOBAL_SWITCHES = new Set([
	"--cascade",
	"--dry-run",
	"--fix",
	"--force",
	"--include-secrets",
	"--json",
	"--print",
	"--tls-skip-verify",
	"--token-env",
]);

/** The flags one command accepts beyond the global ones. */
export interface CommandFlagSpec {
	/** Value flags that may repeat (`--arg a --arg b`), in order. */
	lists?: readonly string[];
	/** Flags without a value (`--wait`, `--yes`). */
	switches?: readonly string[];
	/** Value flags given at most once (`--every 1h`). */
	values?: readonly string[];
}

export interface CommandFlags {
	lists: Map<string, string[]>;
	/** Tokens that are neither flags nor flag values, in order. */
	positional: string[];
	switches: Set<string>;
	values: Map<string, string>;
}

/** Parse `rawArgs` against `spec`; an unknown flag is a usage error naming `usage`. */
export function parseCommandFlags(
	rawArgs: readonly string[],
	spec: CommandFlagSpec,
	usage: string
): CommandFlags {
	const parsed: CommandFlags = {
		lists: new Map(),
		positional: [],
		switches: new Set(),
		values: new Map(),
	};
	const values = new Set(spec.values ?? []);
	const lists = new Set(spec.lists ?? []);
	const switches = new Set(spec.switches ?? []);
	for (let index = 0; index < rawArgs.length; index += 1) {
		const token = rawArgs[index] ?? "";
		if (token === "--") {
			parsed.positional.push(...rawArgs.slice(index + 1));
			break;
		}
		if (!token.startsWith("-") || token === "-") {
			parsed.positional.push(token);
			continue;
		}
		if (switches.has(token)) {
			parsed.switches.add(token);
			continue;
		}
		if (GLOBAL_SWITCHES.has(token)) {
			continue;
		}
		const eq = token.indexOf("=");
		const name = eq === -1 ? token : token.slice(0, eq);
		const takesValue =
			values.has(name) || lists.has(name) || GLOBAL_VALUE_FLAGS.has(name);
		if (!takesValue) {
			throw new UsageError(
				localize("Unknown flag {name}. Usage: {usage}", { name, usage })
			);
		}
		const value = eq === -1 ? rawArgs[index + 1] : token.slice(eq + 1);
		if (eq === -1) {
			index += 1;
		}
		if (GLOBAL_VALUE_FLAGS.has(name)) {
			continue;
		}
		if (value === undefined || value === "") {
			throw new UsageError(
				localize("{name} needs a value. Usage: {usage}", { name, usage })
			);
		}
		if (lists.has(name)) {
			parsed.lists.set(name, [...(parsed.lists.get(name) ?? []), value]);
		} else if (parsed.values.has(name)) {
			throw new UsageError(
				localize("{name} was given more than once. Usage: {usage}", {
					name,
					usage,
				})
			);
		} else {
			parsed.values.set(name, value);
		}
	}
	return parsed;
}
