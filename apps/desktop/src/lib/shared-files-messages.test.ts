import { describe, expect, test } from "bun:test";
import { sharedFilesFromMessages } from "./shared-files-messages.ts";

const SENT_AT: Record<string, number> = { m1: 1000, m2: 2000, m3: 3000 };

const context = {
	agent: { id: "a-default", name: "Default agent" },
	agentName: (id: string) => (id === "a2" ? "Researcher" : undefined),
	conversationId: "c1",
	conversationTitle: "Launch plan",
	sentAt: (messageId: string) => SENT_AT[messageId],
};

describe("sharedFilesFromMessages", () => {
	test("reads user attachments with poster, date and size", () => {
		const files = sharedFilesFromMessages(
			[
				{
					id: "m1",
					metadata: { author: { id: "u1", name: "Mia" } },
					parts: [
						{ text: "see attached", type: "text" },
						{
							filename: "brief.pdf",
							mediaType: "application/pdf",
							type: "file",
							url: "data:application/pdf;base64,AAAA",
						},
					],
					role: "user",
				},
			],
			context
		);
		expect(files).toHaveLength(1);
		expect(files[0]).toMatchObject({
			conversationId: "c1",
			conversationTitle: "Launch plan",
			createdAt: 1000,
			id: "c1:m1:1",
			messageId: "m1",
			name: "brief.pdf",
			origin: "attachment",
			postedBy: { id: "u1", kind: "user", name: "Mia" },
			size: 3,
		});
	});

	test("never keeps a node path as the address", () => {
		const files = sharedFilesFromMessages(
			[
				{
					id: "m1",
					parts: [
						{
							filename: "secret.txt",
							type: "file",
							url: "file:///Users/me/secret.txt",
						},
						{ type: "file", url: "/etc/passwd" },
					],
					role: "user",
				},
			],
			context
		);
		expect(files).toHaveLength(1);
		expect(files[0]?.name).toBe("secret.txt");
		expect(files[0]?.url).toBeUndefined();
	});

	test("an image an agent sends counts as generated, named by metadata", () => {
		const files = sharedFilesFromMessages(
			[
				{
					id: "m2",
					metadata: { agentId: "a2" },
					parts: [
						{
							filename: "chart.png",
							mediaType: "image/png",
							type: "file",
							url: "https://cdn.test/chart.png",
						},
						{
							filename: "data.csv",
							mediaType: "text/csv",
							type: "file",
							url: "https://cdn.test/data.csv",
						},
					],
					role: "assistant",
				},
			],
			context
		);
		expect(files.map((f) => [f.name, f.origin, f.postedBy.name])).toEqual([
			["chart.png", "generated", "Researcher"],
			["data.csv", "attachment", "Researcher"],
		]);
	});

	test("an agent without metadata falls back to the chat's agent", () => {
		const [only] = sharedFilesFromMessages(
			[
				{
					id: "m2",
					parts: [{ filename: "a.zip", type: "file", url: "https://x.test/a" }],
					role: "assistant",
				},
			],
			context
		);
		expect(only?.postedBy).toEqual({
			id: "a-default",
			kind: "agent",
			name: "Default agent",
		});
	});

	test("lists only completed generated images, with a short prompt name", () => {
		const longPrompt = "a".repeat(100);
		const files = sharedFilesFromMessages(
			[
				{
					id: "m3",
					parts: [
						{
							data: { prompt: "cat", status: "pending" },
							type: "data-image-generation",
						},
						{
							data: {
								prompt: longPrompt,
								status: "complete",
								url: "data:image/png;base64,AAAA",
							},
							type: "data-image-generation",
						},
						{
							data: {
								prompt: "dog",
								status: "complete",
								url: "file:///tmp/dog.png",
							},
							type: "data-image-generation",
						},
					],
					role: "assistant",
				},
			],
			context
		);
		expect(files).toHaveLength(1);
		expect(files[0]?.id).toBe("c1:m3:1");
		expect(files[0]?.origin).toBe("generated");
		expect(files[0]?.name.length).toBe(60);
		expect(files[0]?.name.endsWith("…")).toBe(true);
	});

	test("reads artifacts from create results and render inputs", () => {
		const files = sharedFilesFromMessages(
			[
				{
					id: "m3",
					parts: [
						{
							input: { title: "Q4 report" },
							output: {
								id: "doc1",
								mime: "application/pdf",
								size: 2048,
								space_id: "space1",
								url: "/api/spaces/space1/documents/doc1/blob",
							},
							state: "output-available",
							toolCallId: "call1",
							type: "tool-artifact.create",
						},
						{
							input: { content: "<p>hi</p>", kind: "html", title: "Page" },
							toolCallId: "call2",
							toolName: "artifact.render",
							type: "dynamic-tool",
						},
						{
							input: { title: "No result yet" },
							toolCallId: "call3",
							type: "tool-artifact.create",
						},
						{
							input: { query: "x" },
							toolCallId: "c4",
							type: "tool-web.search",
						},
					],
					role: "assistant",
				},
			],
			context
		);
		expect(files).toHaveLength(2);
		expect(files[0]).toMatchObject({
			docId: "doc1",
			mediaType: "application/pdf",
			name: "Q4 report",
			origin: "artifact",
			size: 2048,
			spaceId: "space1",
		});
		// The blob route is relative: kept as the stored file, not as a URL.
		expect(files[0]?.url).toBeUndefined();
		expect(files[0]?.artifact?.id).toBe("artifact-call1");
		expect(files[1]).toMatchObject({ name: "Page", origin: "artifact" });
		expect(files[1]?.artifact?.content).toBe("<p>hi</p>");
	});

	test("a person cannot plant an artifact or generated image", () => {
		const files = sharedFilesFromMessages(
			[
				{
					id: "m1",
					parts: [
						{
							input: { content: "x", title: "Fake" },
							toolCallId: "c",
							type: "tool-artifact.render",
						},
						{
							data: { status: "complete", url: "https://x.test/a.png" },
							type: "data-image-generation",
						},
					],
					role: "user",
				},
			],
			context
		);
		expect(files).toEqual([]);
	});

	test("reads legacy attachments outside the parts", () => {
		const files = sharedFilesFromMessages(
			[
				{
					experimental_attachments: [
						{
							contentType: "image/png",
							name: "old.png",
							url: "data:image/png;base64,AAAA",
						},
						null,
						"junk",
					],
					id: "m1",
					parts: [],
					role: "user",
				},
			],
			context
		);
		expect(files.map((f) => f.id)).toEqual(["c1:m1:attachment-0"]);
		expect(files[0]?.mediaType).toBe("image/png");
	});

	test("malformed parts and messages add no row and never throw", () => {
		const files = sharedFilesFromMessages(
			[
				{ parts: [null, 7, "x", { type: "file" }, { type: 5 }], role: "user" },
				{
					metadata: "bad",
					parts: [{ type: "file", url: 9 }],
					role: "assistant",
				},
				{},
			],
			context
		);
		expect(files).toEqual([]);
	});

	test("a message without an id gets a stable index id", () => {
		const [only] = sharedFilesFromMessages(
			[
				{
					parts: [{ filename: "a.txt", type: "file" }],
					role: "user",
				},
			],
			context
		);
		expect(only?.id).toBe("c1:message-0:0");
		expect(only?.createdAt).toBeUndefined();
	});

	test("falls back to the stamp the chat page puts on a message", () => {
		const part = { filename: "a.txt", type: "file" };
		const files = sharedFilesFromMessages(
			[
				{ createdAt: new Date(5000), id: "x1", parts: [part], role: "user" },
				{ createdAt: 7000, id: "x2", parts: [part], role: "user" },
				{ createdAt: "soon", id: "x3", parts: [part], role: "user" },
				{ createdAt: new Date(9000), id: "m1", parts: [part], role: "user" },
			],
			context
		);
		// The context's own stamp wins over the message's (m1 is 1000 there).
		expect(files.map((f) => f.createdAt)).toEqual([
			5000,
			7000,
			undefined,
			1000,
		]);
	});
});
