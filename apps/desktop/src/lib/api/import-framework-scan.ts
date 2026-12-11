// apps/desktop/src/lib/api/import-framework-scan.ts
//
// Mastra and LangChain (LangGraph included) are frameworks, not import
// sources: an app built on one keeps its code and talks to Ryu through the SDK
// adapters (`@ryuhq/sdk/mastra`, `@ryuhq/sdk/langchain`). A Core from before
// that change still reports such a project folder as `mastra` or `langchain`
// and offers agents read out of its source code. This module turns that scan
// into what any plain project folder gets, so no list names the two
// frameworks and no agent is made from source code.

/** `source` values an older Core reports for a framework project. */
export const FRAMEWORK_SCAN_SOURCES = ["mastra", "langchain"] as const;

/** True when Core reported the folder as a framework project. */
export function isFrameworkScanSource(source: unknown): boolean {
	return (
		typeof source === "string" &&
		(FRAMEWORK_SCAN_SOURCES as readonly string[]).includes(source)
	);
}

/** An agent Core read out of a source file has the id `agent/<file>#<n>`;
    a plain folder's agents (`agent/<file>`) carry no index. */
const CODE_AGENT_ID = /^agent\/.+#\d+$/;

/** The English scan warnings that only a framework project produces: agents
    built at runtime, code that is not converted, and the framework's `.env`
    credential note. */
const FRAMEWORK_WARNINGS: readonly RegExp[] = [
	/^One agent whose instructions are built at runtime was not imported /,
	/^\d+ agents whose instructions are built at runtime were not imported /,
	/^Tools, workflows, and graphs in (Mastra|LangChain) code are not converted\./,
	/^The (Mastra|LangChain) \.env file holds /,
];

export interface FrameworkScanParts<Item, Notice> {
	items: readonly Item[];
	notices: readonly Notice[];
	warnings: readonly string[];
}

/**
 * The scan of a framework project as a plain folder: code-defined agents and
 * the framework warnings are dropped, everything else stays. Notices are kept
 * in step with the warnings they belong to.
 */
export function asPlainFolderParts<
	Item extends { id: string; kind: string },
	Notice,
>(
	parts: FrameworkScanParts<Item, Notice>
): { items: Item[]; notices: Notice[]; warnings: string[] } {
	const keep = parts.warnings.map(
		(warning) => !FRAMEWORK_WARNINGS.some((pattern) => pattern.test(warning))
	);
	return {
		items: parts.items.filter(
			(item) => !(item.kind === "agent" && CODE_AGENT_ID.test(item.id))
		),
		notices:
			parts.notices.length === parts.warnings.length
				? parts.notices.filter((_, index) => keep[index])
				: [...parts.notices],
		warnings: parts.warnings.filter((_, index) => keep[index]),
	};
}
