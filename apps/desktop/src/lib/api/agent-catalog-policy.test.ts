import { describe, expect, test } from "bun:test";
import { createFetchFixture } from "../../test-fixtures/native-fetch-fixture.ts";
import { fetchPolicyBlockedAgentIds } from "./agent-catalog-policy.ts";

const target = {
	token: null,
	url: "http://127.0.0.1:7980",
	userJwt: null,
};

async function blockedIds(body: unknown) {
	const originalFetch = globalThis.fetch;
	const requests: { method: string; url: string }[] = [];
	globalThis.fetch = createFetchFixture(
		originalFetch,
		async (input: RequestInfo | URL, init?: RequestInit) => {
			requests.push({ method: init?.method ?? "GET", url: String(input) });
			return Response.json(body);
		}
	);
	try {
		const ids = await fetchPolicyBlockedAgentIds(target);
		return { ids: [...ids].sort(), requests };
	} finally {
		globalThis.fetch = originalFetch;
	}
}

describe("organization blocks in the agent catalog", () => {
	test("keeps the ids Core marks as blocked by policy", async () => {
		const { ids, requests } = await blockedIds({
			agents: [
				{ id: "ryu", added: true, available: true, policy_blocked: false },
				{ id: "acp:claude", available: false, policy_blocked: true },
				{ id: "acp:cursor", available: false, policy_blocked: false },
				{ id: "acp:codex", available: false, policy_blocked: true },
				{ id: "acp:gemini", available: true },
				{ id: "acp:goose", available: true, policy_blocked: null },
			],
		});
		expect(ids).toEqual(["acp:claude", "acp:codex"]);
		// One read of the catalog without versions; nothing is written.
		expect(requests).toEqual([
			{
				method: "GET",
				url: `${target.url}/api/agents/catalog?versions=0`,
			},
		]);
	});

	test("an older node that sends no policy flag blocks nothing", async () => {
		const { ids } = await blockedIds({
			agents: [{ id: "acp:claude", available: false }],
		});
		expect(ids).toEqual([]);
	});

	test("an empty answer blocks nothing", async () => {
		expect((await blockedIds({})).ids).toEqual([]);
	});
});
