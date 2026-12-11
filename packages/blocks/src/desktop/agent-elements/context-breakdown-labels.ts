import { formatMessage, type MessageValuesInput } from "@ryu/i18n/core";

/**
 * Localized copy for the Context panel's rows. Core sends each segment with an
 * English `label`/`detail` plus stable `labelKey`, `detailKey` and `counts`
 * (`apps/core/src/sidecar/adapters/context_breakdown/segment.rs`); this module
 * turns the keys into whole `tl()` sentences with ICU plurals. A key this build
 * does not know (a newer Core) falls back to Core's English text.
 */

/** Translator shape: `useLiteralMessages()` in React, English by default. */
export type ContextLiteral = (
	source: string,
	values?: MessageValuesInput
) => string;

/** English-only formatter for callers outside a translated tree (tests, SSR). */
export const englishContextLiteral: ContextLiteral = (source, values = {}) =>
	formatMessage(source, values, "en");

/** The numbers behind a segment's detail. Mirrors Core's `SegmentCounts`. */
export interface ContextSegmentCounts {
	images?: number;
	messages?: number;
	servers?: number;
	skills?: number;
	tools?: number;
}

/** The fields of a segment the copy depends on. */
export interface ContextSegmentCopy {
	counts?: ContextSegmentCounts;
	detail?: string;
	detailKey?: string;
	label: string;
	labelKey?: string;
}

/** `labelKey` → translated label. Each entry is a literal so extraction sees it. */
function segmentLabelFor(key: string, tl: ContextLiteral): string | undefined {
	switch (key) {
		case "agent_instructions":
			return tl("Agent instructions");
		case "attached_documents":
			return tl("Attached documents");
		case "auto_recall":
			return tl("Auto-recall");
		case "brief_replies":
			return tl("Brief replies");
		case "compacted_summary":
			return tl("Compacted summary");
		case "conversation_history":
			return tl("Conversation history");
		case "generative_ui_screen":
			return tl("Generative UI screen");
		case "goals":
			return tl("Goals");
		case "handoff_summary":
			return tl("Handoff summary");
		case "images":
			return tl("Images");
		case "long_term_memory":
			return tl("Long-term memory");
		case "memory":
			return tl("Memory");
		case "organization_managed_instructions":
			return tl("Organization-managed instructions");
		case "output_style":
			return tl("Output style");
		case "persona":
			return tl("Persona");
		case "project_instructions":
			return tl("Project instructions");
		case "referenced_chats":
			return tl("Referenced chats");
		case "ryu_docs":
			return tl("Ryu docs");
		case "ryu_everyday_setup_guide":
			return tl("Ryu everyday setup guide");
		case "skills":
			return tl("Skills");
		case "tool_definitions":
			return tl("Tool definitions");
		case "working_memory":
			return tl("Working memory");
		default:
			return;
	}
}

/**
 * The handful of groups the composer's context card names. The Context panel
 * lists every row Core sends; the card is a glance, so Core's kinds are folded
 * into the few a reader thinks in.
 */
export type ContextCardGroup =
	| "chat"
	| "files"
	| "memory"
	| "skills"
	| "system"
	| "tools";

/**
 * Core's `kind` → the card group it counts under, or `undefined` for a kind
 * this build does not know (it then counts under "Other"). Kinds are Core's
 * stable category ids (`context_breakdown/segment.rs`).
 */
export function contextCardGroupOf(kind: string): ContextCardGroup | undefined {
	switch (kind) {
		// A compacted summary is the conversation, shortened.
		case "compact":
		case "messages":
			return "chat";
		case "documents":
		case "images":
			return "files";
		case "memory":
		case "recall":
			return "memory";
		case "skills":
			return "skills";
		// Everything that makes up the system prompt.
		case "instructions":
		case "persona":
		case "system":
			return "system";
		case "tools":
			return "tools";
		default:
			return;
	}
}

/** A card group's one-word chip name. Each is a literal so extraction sees it. */
export function contextCardGroupLabel(
	group: ContextCardGroup,
	tl: ContextLiteral = englishContextLiteral
): string {
	switch (group) {
		case "chat":
			return tl("Chat");
		case "files":
			return tl("Files");
		case "memory":
			return tl("Memory");
		case "skills":
			return tl("Skills");
		case "system":
			return tl("System");
		default:
			return tl("Tools");
	}
}

function isCount(value: number | undefined): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** `detailKey` + `counts` → translated detail, or `undefined` when unknown. */
function segmentDetailFor(
	key: string,
	counts: ContextSegmentCounts,
	tl: ContextLiteral
): string | undefined {
	switch (key) {
		case "images":
			return isCount(counts.images)
				? tl("{count, plural, one {# image} other {# images}}", {
						count: counts.images,
					})
				: undefined;
		case "messages":
			return isCount(counts.messages)
				? tl("{count, plural, one {# message} other {# messages}}", {
						count: counts.messages,
					})
				: undefined;
		case "replayed_turns":
			return tl("replayed turns");
		case "skills":
			return isCount(counts.skills)
				? tl("{count, plural, one {# enabled} other {# enabled}}", {
						count: counts.skills,
					})
				: undefined;
		case "tools":
			return isCount(counts.tools) && isCount(counts.servers)
				? tl(
						"{tools, plural, one {# tool} other {# tools}} across {servers, plural, one {# server} other {# servers}}",
						{ servers: counts.servers, tools: counts.tools }
					)
				: undefined;
		default:
			return;
	}
}

/** The row label to show: translated by key, else Core's English label. */
export function contextSegmentLabel(
	segment: ContextSegmentCopy,
	tl: ContextLiteral = englishContextLiteral
): string {
	const key = segment.labelKey;
	return (key ? segmentLabelFor(key, tl) : undefined) ?? segment.label;
}

/** The row detail to show: translated by key, else Core's English detail. */
export function contextSegmentDetail(
	segment: ContextSegmentCopy,
	tl: ContextLiteral = englishContextLiteral
): string | undefined {
	const key = segment.detailKey;
	if (!key) {
		return segment.detail;
	}
	return segmentDetailFor(key, segment.counts ?? {}, tl) ?? segment.detail;
}
