import { afterEach, describe, expect, test } from "bun:test";
import type { NativeArtifactObservation } from "@ryu/blocks/desktop/agent-elements/native-artifact-observation.ts";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import { fetchArtifactContent } from "./ChatPage.helpers.ts";

// The payload of an artifact card comes from an agent's tool call or tool
// result. These tests hold that the node credentials are only ever sent to the
// Space document blob route, addressed by ids, and never to a path the payload
// spelled out.

const NODE = "http://node.test:7700";
const TARGET: ApiTarget = { token: "node-token", url: NODE };
const SPACE = "0b6f8f0e-0d0c-4c57-9a55-5f2f3a8f4c11";
const DOC = "7d0c1a52-3d1e-4e0a-8a43-0b1c2d3e4f50";
const BLOB = `/api/spaces/${SPACE}/documents/${DOC}/blob`;

interface SeenRequest {
	authorization: string | null;
	url: string;
}

const realFetch = globalThis.fetch;
let seen: SeenRequest[] = [];

function answerWith(status: number, body: string) {
	seen = [];
	const fake = (input: RequestInfo | URL, init?: RequestInit) => {
		const headers = new Headers(init?.headers);
		seen.push({
			authorization: headers.get("Authorization"),
			url: String(input),
		});
		return Promise.resolve(new Response(body, { status }));
	};
	globalThis.fetch = Object.assign(fake, { preconnect: () => undefined });
}

afterEach(() => {
	globalThis.fetch = realFetch;
});

function read(payload: NativeArtifactObservation | null | undefined) {
	return fetchArtifactContent(TARGET, payload);
}

describe("fetchArtifactContent reads by ids", () => {
	test("a created result with good ids reads the blob route of those ids", async () => {
		answerWith(200, "file text");
		expect(await read({ docId: DOC, spaceId: SPACE })).toBe("file text");
		expect(seen).toEqual([
			{ authorization: "Bearer node-token", url: `${NODE}${BLOB}` },
		]);
	});

	test("the ids win over a url that names another route", async () => {
		answerWith(200, "file text");
		await read({ docId: DOC, spaceId: SPACE, url: "/api/vault/secrets" });
		expect(seen.map((request) => request.url)).toEqual([`${NODE}${BLOB}`]);
	});

	test("ids of every allowed character read their own blob route", async () => {
		answerWith(200, "file text");
		await read({ docId: "Doc_1-b", spaceId: "x".repeat(128) });
		expect(seen.map((request) => request.url)).toEqual([
			`${NODE}/api/spaces/${"x".repeat(128)}/documents/Doc_1-b/blob`,
		]);
	});

	test("a url that is exactly the blob route still reads (a result with no ids)", async () => {
		answerWith(200, "file text");
		expect(await read({ url: BLOB })).toBe("file text");
		expect(seen.map((request) => request.url)).toEqual([`${NODE}${BLOB}`]);
	});

	test("a failed answer reads as null", async () => {
		answerWith(404, "not found");
		expect(await read({ docId: DOC, spaceId: SPACE })).toBeNull();
		expect(seen.map((request) => request.url)).toEqual([`${NODE}${BLOB}`]);
	});

	test("a failed request reads as null", async () => {
		seen = [];
		const failing = () => Promise.reject(new TypeError("network down"));
		globalThis.fetch = Object.assign(failing, { preconnect: () => undefined });
		expect(await read({ docId: DOC, spaceId: SPACE })).toBeNull();
	});
});

describe("fetchArtifactContent never requests an agent-chosen path", () => {
	const OTHER_ROUTES = [
		"/api/vault/secrets",
		"/api/vault/items/abc",
		"/api/operations",
		"api/operations",
		"/api/settings",
		`/api/spaces/${SPACE}/documents/${DOC}`,
		`/api/spaces/${SPACE}/documents`,
		`/api/spaces/${SPACE}/documents/${DOC}/blob/extra`,
		`/api/spaces/${SPACE}/documents/${DOC}/blob/`,
		`/api/spaces/${SPACE}/documents/${DOC}/blob?x=1`,
		`/api/spaces/${SPACE}/documents/${DOC}/blob#x`,
		`/api/spaces/${SPACE}/files/${DOC}/blob`,
		`/api/v2/spaces/${SPACE}/documents/${DOC}/blob`,
		`/API/spaces/${SPACE}/documents/${DOC}/blob`,
		`/x/..${BLOB}`,
		`/${BLOB}`,
		BLOB.slice(1),
		`//evil.test${BLOB}`,
		`http://evil.test${BLOB}`,
		`${NODE}${BLOB}`,
		` ${BLOB}`,
		`${BLOB}\n`,
		`${BLOB}\n/api/operations`,
	];
	for (const url of OTHER_ROUTES) {
		test(`url ${JSON.stringify(url)} leads to no request`, async () => {
			answerWith(200, "secret");
			expect(await read({ url })).toBeNull();
			expect(seen).toEqual([]);
		});
	}

	const BAD_IDS = [
		"..",
		"a.b",
		"%2e%2e",
		"a%2Fb",
		"a?x=1",
		"a#b",
		"a/b",
		"a\\b",
		"a b",
		"",
		"x".repeat(129),
		"été",
	];
	for (const bad of BAD_IDS) {
		test(`url with ${JSON.stringify(bad)} as the space id is refused`, async () => {
			answerWith(200, "secret");
			expect(
				await read({ url: `/api/spaces/${bad}/documents/${DOC}/blob` })
			).toBeNull();
			expect(seen).toEqual([]);
		});
		test(`url with ${JSON.stringify(bad)} as the document id is refused`, async () => {
			answerWith(200, "secret");
			expect(
				await read({ url: `/api/spaces/${SPACE}/documents/${bad}/blob` })
			).toBeNull();
			expect(seen).toEqual([]);
		});
	}

	for (const bad of BAD_IDS.filter(Boolean)) {
		test(`id ${JSON.stringify(bad)} is refused and does not fall back to the url`, async () => {
			answerWith(200, "secret");
			expect(
				await read({ docId: bad, spaceId: SPACE, url: "/api/operations" })
			).toBeNull();
			expect(
				await read({ docId: DOC, spaceId: bad, url: "/api/operations" })
			).toBeNull();
			expect(await read({ docId: bad, spaceId: SPACE, url: BLOB })).toBeNull();
			expect(seen).toEqual([]);
		});
	}

	test("half a pair of ids is refused, even with a good blob url", async () => {
		answerWith(200, "secret");
		expect(await read({ spaceId: SPACE, url: BLOB })).toBeNull();
		expect(await read({ docId: DOC, url: BLOB })).toBeNull();
		expect(seen).toEqual([]);
	});

	test("ids and a url that are not text name no file", async () => {
		answerWith(200, "secret");
		expect(
			await read({ docId: 7, spaceId: { id: SPACE }, url: "/api/operations" })
		).toBeNull();
		expect(await read({ url: { href: BLOB } })).toBeNull();
		expect(await read({ url: ["/api/operations"] })).toBeNull();
		expect(seen).toEqual([]);
	});

	test("a payload with nothing to read leads to no request", async () => {
		answerWith(200, "secret");
		expect(await read({})).toBeNull();
		expect(await read({ url: "" })).toBeNull();
		expect(await read(null)).toBeNull();
		expect(await read(undefined)).toBeNull();
		expect(seen).toEqual([]);
	});

	test("a payload whose fields throw when read leads to no request", async () => {
		answerWith(200, "secret");
		const hostile = new Proxy<NativeArtifactObservation>(
			{ url: "/api/operations" },
			{
				get() {
					throw new Error("field read");
				},
			}
		);
		expect(await read(hostile)).toBeNull();
		expect(seen).toEqual([]);
	});
});
