import { describe, expect, test } from "bun:test";
import {
	childResults,
	envelopeStatus,
	looseList,
	looseRecord,
	looseText,
	outputText,
	subagentDetails,
	subagentTitle,
} from "./subagent-group-read.ts";

describe("loose readers", () => {
	test("a record is an object that is not an array", () => {
		expect(looseRecord({ a: 1 })).toEqual({ a: 1 });
		expect(looseRecord([1])).toBeNull();
		expect(looseRecord(null)).toBeNull();
		expect(looseRecord("text")).toBeNull();
	});

	test("text is trimmed and anything else is empty", () => {
		expect(looseText("  hello  ")).toBe("hello");
		expect(looseText(4)).toBe("");
		expect(looseText(undefined)).toBe("");
	});

	test("a list is an array and anything else is empty", () => {
		expect(looseList([1, 2])).toEqual([1, 2]);
		expect(looseList({ length: 2 })).toEqual([]);
	});
});

describe("outputText", () => {
	test("reads a bare string", () => {
		expect(outputText("All done")).toBe("All done");
	});

	test("reads a text object", () => {
		expect(outputText({ text: "All done" })).toBe("All done");
	});

	test("reads Core's wrapper around a content envelope", () => {
		expect(
			outputText({
				output: {
					content: [
						{ text: "First", type: "text" },
						{ text: "Second", type: "text" },
					],
					details: { mode: "single" },
				},
				status: "completed",
			})
		).toBe("First\nSecond");
	});

	test("reads the final reply part's wrapper", () => {
		expect(outputText({ output: "The answer", status: "completed" })).toBe(
			"The answer"
		);
	});

	test("reads a result string", () => {
		expect(outputText({ result: "Found it" })).toBe("Found it");
	});

	test("never reads details as prose", () => {
		expect(outputText({ details: { results: [{ task: "x" }] } })).toBe("");
	});

	test("is empty for values with no text", () => {
		expect(outputText(null)).toBe("");
		expect(outputText(undefined)).toBe("");
		expect(outputText(12)).toBe("");
		expect(outputText({})).toBe("");
	});

	test("stops following wrappers that never end", () => {
		const loop: Record<string, unknown> = {};
		loop.output = loop;
		expect(outputText(loop)).toBe("");
	});
});

describe("envelopeStatus", () => {
	test("is the lower-cased status of the wrapper", () => {
		expect(envelopeStatus({ status: "In_Progress" })).toBe("in_progress");
	});

	test("is empty when there is no wrapper", () => {
		expect(envelopeStatus("done")).toBe("");
		expect(envelopeStatus({ output: "x" })).toBe("");
	});
});

describe("subagentDetails", () => {
	test("finds details inside Core's wrapper", () => {
		expect(
			subagentDetails({ output: { details: { mode: "parallel" } } })
		).toEqual({ mode: "parallel" });
	});

	test("finds details on a bare producer result", () => {
		expect(subagentDetails({ details: { mode: "single" } })).toEqual({
			mode: "single",
		});
	});

	test("is null when the output carries none", () => {
		expect(subagentDetails("text")).toBeNull();
		expect(subagentDetails({ output: "text" })).toBeNull();
	});
});

describe("childResults", () => {
	const output = {
		output: {
			details: {
				results: [
					{
						agent: "researcher",
						exitCode: 0,
						messages: [
							{
								content: [{ text: "Look at this", type: "text" }],
								role: "user",
							},
							{
								content: [
									{ text: "Thinking about it", type: "text" },
									{ name: "read", type: "toolCall" },
								],
								role: "assistant",
							},
							{
								content: [{ text: "file body", type: "text" }],
								role: "toolResult",
							},
							{
								content: [{ text: "## Findings\nTwo issues.", type: "text" }],
								role: "assistant",
							},
						],
						ryuSteps: [
							{ id: "agent-0", name: "Agent", status: "completed" },
							{ input: { path: "a.ts" }, name: "read", status: "completed" },
							"not a step",
						],
						stopReason: "stop",
						task: "Review the parser",
					},
					{
						agent: "tester",
						errorMessage: "",
						exitCode: -1,
						messages: [],
						task: "Run the tests",
					},
					{
						agent: "writer",
						exitCode: 1,
						messages: [{ content: "partial", role: "user" }],
						stderr: "  model refused  ",
						stopReason: "Error",
						task: "Write the summary",
					},
					"not a result",
				],
			},
		},
		status: "completed",
	};

	test("returns one entry per recorded child, in order", () => {
		const results = childResults(output);
		expect(results.map((result) => result.agent)).toEqual([
			"researcher",
			"tester",
			"writer",
		]);
		expect(results.map((result) => result.task)).toEqual([
			"Review the parser",
			"Run the tests",
			"Write the summary",
		]);
	});

	test("the reply is the last assistant text of the child", () => {
		expect(childResults(output)[0]?.reply).toBe("## Findings\nTwo issues.");
	});

	test("a child with no assistant text has no reply", () => {
		const results = childResults(output);
		expect(results[1]?.reply).toBe("");
		expect(results[2]?.reply).toBe("");
	});

	test("exit code -1 means the child is still running", () => {
		const results = childResults(output);
		expect(results[0]?.exitCode).toBe(0);
		expect(results[1]?.exitCode).toBeNull();
		expect(results[2]?.exitCode).toBe(1);
	});

	test("the error falls back from errorMessage to stderr", () => {
		const results = childResults(output);
		expect(results[0]?.error).toBe("");
		expect(results[2]?.error).toBe("model refused");
		expect(results[2]?.stopReason).toBe("error");
	});

	test("keeps only steps that are records", () => {
		expect(childResults(output)[0]?.steps).toHaveLength(2);
		expect(childResults(output)[1]?.steps).toEqual([]);
	});

	test("reads a string assistant message", () => {
		const results = childResults({
			details: {
				results: [
					{ messages: [{ content: "Plain answer", role: "assistant" }] },
				],
			},
		});
		expect(results[0]?.reply).toBe("Plain answer");
	});

	test("is empty when the output records no children", () => {
		expect(childResults("All done")).toEqual([]);
		expect(childResults({ output: "x", status: "completed" })).toEqual([]);
		expect(childResults({ details: { results: "none" } })).toEqual([]);
	});
});

describe("subagentTitle", () => {
	test("prefers the description", () => {
		expect(
			subagentTitle("Audit the parser", "Read every file. Then report.")
		).toBe("Audit the parser");
	});

	test("falls back to the first sentence of the prompt", () => {
		expect(subagentTitle("", "Read every file. Then report.")).toBe(
			"Read every file"
		);
	});

	test("uses the first line that has text", () => {
		expect(
			subagentTitle(undefined, "\n\n  Check the build\nThen the tests")
		).toBe("Check the build");
	});

	test("flattens runs of whitespace", () => {
		expect(subagentTitle("Check   the\tbuild", "")).toBe("Check the build");
	});

	test("cuts a long title at 80 characters with an ellipsis", () => {
		const title = subagentTitle("word ".repeat(40), "");
		expect([...title]).toHaveLength(80);
		expect(title.endsWith("…")).toBe(true);
	});

	test("counts characters, not UTF-16 units", () => {
		const title = subagentTitle("😀".repeat(100), "");
		expect([...title]).toHaveLength(80);
		expect(title.startsWith("😀")).toBe(true);
	});

	test("is empty when there is neither a description nor a prompt", () => {
		expect(subagentTitle(undefined, undefined)).toBe("");
		expect(subagentTitle("   ", 12)).toBe("");
	});

	test("keeps a title that is only punctuation after trimming stops", () => {
		expect(subagentTitle("Done?", "")).toBe("Done");
		expect(subagentTitle("...", "")).toBe("...");
	});
});
