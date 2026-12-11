// Argument parsing for `ryu migrate`.

import { tf } from "../i18n/translate.ts";
import {
	FRAMEWORK_DOCS_PATH,
	FRAMEWORK_NAMES,
	ITEM_KINDS,
	type ItemKind,
	itemKindSchema,
	SOURCE_ALIASES,
	type SourceId,
	sourceIdSchema,
} from "./migrate-sources.ts";
import { UsageError } from "./types.ts";

/** Parsed `ryu migrate` options. Global flags (`--json`, `--dry-run`) come
 *  from the dispatcher; the rest are parsed from the raw argv here. */
export interface MigrateArgs {
	only: ItemKind[] | null;
	path: string | null;
	secrets: boolean;
	source: SourceId | null;
	yes: boolean;
}

export function parseMigrateArgs(rawArgs: readonly string[]): MigrateArgs {
	const parsed: MigrateArgs = {
		only: null,
		path: null,
		secrets: false,
		source: null,
		yes: false,
	};
	const positional: string[] = [];
	for (let i = 0; i < rawArgs.length; i++) {
		const token = rawArgs[i] ?? "";
		const [name, inline] = token.startsWith("--")
			? (token.split(/=(.*)/s, 2) as [string, string | undefined])
			: [token, undefined];
		const value = () => {
			if (inline !== undefined) {
				return inline;
			}
			i++;
			const next = rawArgs[i];
			if (next === undefined) {
				throw new UsageError(`${name} needs a value.`);
			}
			return next;
		};
		if (name === "--yes" || name === "-y") {
			parsed.yes = true;
		} else if (name === "--secrets" || name === "--migrate-secrets") {
			parsed.secrets = true;
		} else if (name === "--path" || name === "--source") {
			parsed.path = value();
		} else if (name === "--only") {
			parsed.only = parseKinds(value());
		} else if (name === "--node") {
			value();
		} else if (!token.startsWith("-")) {
			positional.push(token);
		}
	}
	const [first, second] = positional;
	if (first && FRAMEWORK_NAMES.has(first.toLowerCase())) {
		throw new FrameworkSourceError();
	}
	if (first) {
		const source = resolveSourceId(first);
		if (source) {
			parsed.source = source;
			parsed.path ??= second ?? null;
		} else {
			parsed.path ??= first;
		}
	}
	return parsed;
}

/**
 * `ryu migrate mastra|langchain|langgraph`: these are frameworks, not import
 * sources. A runtime error (exit 1), like a source folder that is not there,
 * that says why and where to go instead.
 */
export class FrameworkSourceError extends Error {
	constructor() {
		super(
			tf(
				"Mastra and LangChain are frameworks, not import sources. Keep your code and point it at Ryu with @ryuhq/sdk/mastra or @ryuhq/sdk/langchain. See {docs}",
				{ docs: FRAMEWORK_DOCS_PATH }
			)
		);
		this.name = "FrameworkSourceError";
	}
}

export function resolveSourceId(token: string): SourceId | null {
	const lower = token.toLowerCase();
	const parsed = sourceIdSchema.safeParse(lower);
	if (parsed.success) {
		return parsed.data;
	}
	return SOURCE_ALIASES.get(lower) ?? null;
}

function parseKinds(raw: string): ItemKind[] {
	const kinds: ItemKind[] = [];
	for (const part of raw.split(",")) {
		const normalized = part.trim().toLowerCase().replace(/-/g, "_");
		const singular = normalized.endsWith("s")
			? normalized.slice(0, -1)
			: normalized;
		const alias =
			singular === "mcp"
				? "mcp_server"
				: singular === "chat" || singular === "conversation"
					? "conversations"
					: singular;
		const parsed = itemKindSchema.safeParse(alias);
		if (!parsed.success) {
			throw new UsageError(
				tf('Unknown kind "{part}". Use: {kinds}.', {
					kinds: ITEM_KINDS.join(", "),
					part,
				})
			);
		}
		kinds.push(parsed.data);
	}
	return kinds;
}
