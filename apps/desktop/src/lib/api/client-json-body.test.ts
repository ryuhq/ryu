import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { readJsonBody } from "./client-json-body.ts";

/** A response whose body stream breaks off before it can be read. */
function brokenBody(status: number): Response {
	return new Response(
		new ReadableStream({
			start(controller) {
				controller.error(new Error("connection reset"));
			},
		}),
		{ status }
	);
}

describe("readJsonBody with an unreadable body", () => {
	test("a 2xx whose body breaks off is reported as a failure, not an empty success", async () => {
		const result = await readJsonBody(
			brokenBody(200),
			"List files",
			z.object({ files: z.array(z.string()) })
		);

		expect(result.status).toBe(200);
		expect(result.data).toBeNull();
		expect(result.error).toBe(
			"List files failed: the response could not be read."
		);
	});

	test("a non-2xx whose body breaks off still reports its status line", async () => {
		const result = await readJsonBody(
			brokenBody(502),
			"List files",
			z.object({ files: z.array(z.string()) })
		);

		expect(result.data).toBeNull();
		expect(result.error).toBe("List files failed: 502");
	});
});
