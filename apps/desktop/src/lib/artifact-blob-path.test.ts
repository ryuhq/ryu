import { describe, expect, test } from "bun:test";
import { artifactBlobPath } from "./artifact-blob-path.ts";

// The rule alone, without a request. That no request leaves for a refused
// payload is held by pages/ChatPage.artifact-read.test.ts.

const SPACE = "0b6f8f0e-0d0c-4c57-9a55-5f2f3a8f4c11";
const DOC = "7d0c1a52-3d1e-4e0a-8a43-0b1c2d3e4f50";
const BLOB = `/api/spaces/${SPACE}/documents/${DOC}/blob`;

describe("artifactBlobPath", () => {
	test("builds the blob route from a pair of ids", () => {
		expect(artifactBlobPath({ docId: DOC, spaceId: SPACE })).toBe(BLOB);
		expect(artifactBlobPath({ docId: "d_1-B", spaceId: "s" })).toBe(
			"/api/spaces/s/documents/d_1-B/blob"
		);
	});

	test("the ids decide, whatever the url says", () => {
		expect(
			artifactBlobPath({ docId: DOC, spaceId: SPACE, url: "/api/operations" })
		).toBe(BLOB);
		expect(
			artifactBlobPath({
				docId: DOC,
				spaceId: SPACE,
				url: "/api/spaces/other/documents/other/blob",
			})
		).toBe(BLOB);
	});

	test("with no ids, takes them out of a url that is exactly the blob route", () => {
		expect(artifactBlobPath({ url: BLOB })).toBe(BLOB);
	});

	test("never returns a path the payload spelled out", () => {
		for (const url of [
			"/api/vault/secrets",
			"/api/operations",
			`${BLOB}?download=1`,
			`${BLOB}/..`,
			`/api/spaces/${SPACE}/documents/..%2F..%2Fvault/blob`,
			`/api/spaces/${SPACE}/documents/a/b/blob`,
			`/api/spaces/${SPACE}/documents/a.b/blob`,
			`http://evil.test${BLOB}`,
		]) {
			expect(artifactBlobPath({ url })).toBeNull();
		}
	});

	test("refuses an id that does not look like an id, and half a pair", () => {
		for (const bad of ["..", "a.b", "a%2Fb", "a?b", "a/b", "x".repeat(129)]) {
			expect(artifactBlobPath({ docId: bad, spaceId: SPACE })).toBeNull();
			expect(artifactBlobPath({ docId: DOC, spaceId: bad })).toBeNull();
			expect(
				artifactBlobPath({ docId: bad, spaceId: SPACE, url: BLOB })
			).toBeNull();
		}
		expect(artifactBlobPath({ spaceId: SPACE, url: BLOB })).toBeNull();
		expect(artifactBlobPath({ docId: DOC, url: BLOB })).toBeNull();
	});

	test("a payload with nothing that names a file gives null", () => {
		expect(artifactBlobPath(null)).toBeNull();
		expect(artifactBlobPath(undefined)).toBeNull();
		expect(artifactBlobPath({})).toBeNull();
		expect(artifactBlobPath({ url: 7 })).toBeNull();
		expect(artifactBlobPath({ docId: 7, spaceId: [SPACE] })).toBeNull();
	});
});
