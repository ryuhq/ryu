import { describe, expect, test } from "bun:test";
import {
	CONTEXT_KIND_OTHER,
	type ContextBreakdownData,
	contextBands,
	contextKindPieces,
	contextPct,
	formatContextPct,
	OTHER_STYLE,
	SEGMENT_STYLES,
	segmentStyle,
	UNATTRIBUTED_STYLE,
} from "./context-breakdown-model.ts";

function breakdown(
	segments: ContextBreakdownData["segments"],
	overrides: Partial<ContextBreakdownData> = {}
): ContextBreakdownData {
	return {
		attributed: segments.reduce((a, s) => a + s.tokens, 0),
		plane: "acp",
		reserveOutput: 0,
		segments,
		window: 0,
		...overrides,
	};
}

describe("contextBands", () => {
	test("keeps Core's order and colours each category by its kind", () => {
		const bands = contextBands(
			breakdown([
				{ kind: "messages", label: "Conversation history", tokens: 900 },
				{ kind: "skills", label: "Skills", tokens: 400 },
			])
		);
		expect(bands.map((b) => b.key)).toEqual(["messages", "skills"]);
		expect(bands[0]?.className).toBe(SEGMENT_STYLES.messages);
		expect(bands[1]?.className).toBe(SEGMENT_STYLES.skills);
	});

	test("adds an Unattributed band for what the provider billed beyond Core's estimate", () => {
		const bands = contextBands(
			breakdown([{ kind: "skills", label: "Skills", tokens: 1000 }]),
			1500
		);
		expect(bands.at(-1)).toMatchObject({
			key: "unattributed",
			tokens: 500,
		});
	});

	// The ACP plane over-estimates as often as it under-estimates (`len / 3.5` on
	// dense text). A negative band would render as an inverted bar, so the panel
	// must surface the delta numerically instead — see `ContextBreakdownPanel`.
	test("never produces a negative band when Core over-estimates", () => {
		const bands = contextBands(
			breakdown([{ kind: "skills", label: "Skills", tokens: 1000 }]),
			600
		);
		expect(bands).toHaveLength(1);
		expect(bands.every((b) => b.tokens >= 0)).toBe(true);
	});

	test("omits the Unattributed band when nothing is reported", () => {
		const bands = contextBands(
			breakdown([{ kind: "skills", label: "Skills", tokens: 10 }])
		);
		expect(bands.map((b) => b.key)).toEqual(["skills"]);
	});

	test("carries the detail line through", () => {
		const bands = contextBands(
			breakdown([
				{
					detail: "24 tools across 5 servers",
					kind: "tools",
					label: "Tool definitions",
					tokens: 100,
				},
			])
		);
		expect(bands[0]?.detail).toBe("24 tools across 5 servers");
	});
});

describe("segmentStyle", () => {
	test("falls back to muted ink rather than inventing a ninth hue", () => {
		expect(segmentStyle("persona")).toBe(OTHER_STYLE);
		expect(segmentStyle("compact")).toBe(OTHER_STYLE);
	});

	test("gives each of the eight slots a distinct fill", () => {
		const fills = new Set(Object.values(SEGMENT_STYLES));
		expect(fills.size).toBe(Object.keys(SEGMENT_STYLES).length);
	});
});

describe("contextPct", () => {
	test("is zero when the window is unknown", () => {
		expect(contextPct(500, 0)).toBe(0);
	});

	test("floors a tiny share instead of rendering 0.0%", () => {
		expect(formatContextPct(contextPct(1, 100_000))).toBe("<0.1%");
		expect(formatContextPct(0)).toBe("0.0%");
		expect(formatContextPct(contextPct(250, 1000))).toBe("25.0%");
	});
});

describe("contextKindPieces", () => {
	test("sums Core's rows into the card's groups, largest first", () => {
		const pieces = contextKindPieces(
			breakdown([
				{ kind: "instructions", label: "Goals", tokens: 300 },
				{ kind: "messages", label: "Conversation history", tokens: 6000 },
				{ kind: "system", label: "Ryu docs", tokens: 500 },
				{ kind: "documents", label: "Attached documents", tokens: 2000 },
				{ kind: "compact", label: "Compacted summary", tokens: 400 },
				{ kind: "images", label: "Images", tokens: 100 },
				{ kind: "persona", label: "Persona", tokens: 50 },
				{ kind: "recall", label: "Auto-recall", tokens: 70 },
				{ kind: "memory", label: "Memory", tokens: 30 },
			]),
			9450
		);
		expect(pieces?.map((p) => [p.key, p.label, p.tokens])).toEqual([
			["chat", "Chat", 6400],
			["files", "Files", 2100],
			["system", "System", 850],
			["memory", "Memory", 100],
		]);
		// Each group wears its main kind's hue, as the Context panel does.
		expect(pieces?.map((p) => p.className)).toEqual([
			SEGMENT_STYLES.messages,
			SEGMENT_STYLES.documents,
			SEGMENT_STYLES.instructions,
			SEGMENT_STYLES.memory,
		]);
	});

	test("what Core could not attribute becomes Other, so the bar reaches the reported count", () => {
		const pieces = contextKindPieces(
			breakdown([
				{ kind: "messages", label: "Conversation history", tokens: 700 },
			]),
			1000
		);
		expect(pieces?.map((p) => [p.key, p.tokens])).toEqual([
			["chat", 700],
			[CONTEXT_KIND_OTHER, 300],
		]);
		expect(pieces?.at(-1)?.className).toBe(UNATTRIBUTED_STYLE);
		expect(pieces?.at(-1)?.label).toBe("Other");
	});

	test("names five groups at most; the sixth and unknown kinds fold into Other", () => {
		const pieces = contextKindPieces(
			breakdown([
				{ kind: "messages", label: "Conversation history", tokens: 600 },
				{ kind: "documents", label: "Attached documents", tokens: 500 },
				{ kind: "tools", label: "Tool definitions", tokens: 400 },
				{ kind: "skills", label: "Skills", tokens: 300 },
				{ kind: "system", label: "Ryu docs", tokens: 200 },
				{ kind: "memory", label: "Memory", tokens: 100 },
				{ kind: "from_a_newer_core", label: "Something new", tokens: 50 },
			]),
			2150
		);
		expect(pieces?.map((p) => p.key)).toEqual([
			"chat",
			"files",
			"tools",
			"skills",
			"system",
			CONTEXT_KIND_OTHER,
		]);
		expect(pieces?.at(-1)?.tokens).toBe(150);
	});

	test("an over-estimate is scaled to fit instead of overflowing the bar", () => {
		const pieces = contextKindPieces(
			breakdown([
				{ kind: "messages", label: "Conversation history", tokens: 900 },
				{ kind: "tools", label: "Tool definitions", tokens: 300 },
			]),
			600
		);
		// The chips keep Core's counts; only the drawn widths shrink.
		expect(pieces?.map((p) => p.tokens)).toEqual([900, 300]);
		expect(pieces?.map((p) => p.weight)).toEqual([450, 150]);
	});

	test("draws nothing by group when Core saw less than half of the window", () => {
		expect(
			contextKindPieces(
				breakdown([{ kind: "skills", label: "Skills", tokens: 400 }]),
				10_000
			)
		).toBeNull();
		expect(contextKindPieces(breakdown([]), 0)).toBeNull();
	});
});
