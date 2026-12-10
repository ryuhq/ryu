import { describe, expect, it } from "bun:test";
import {
	computerNodeId,
	modelRouteNodes,
	routableNodes,
} from "./local-egress.ts";
import type { ManagedNode } from "./managed-nodes.ts";

function node(overrides: Partial<ManagedNode>): ManagedNode {
	return {
		id: "node-1",
		lastSeenAt: null,
		name: "Cloud",
		orgId: "org-1",
		orgName: null,
		ownerUserId: "user-1",
		scope: "personal",
		url: "https://node.example:7980",
		userJwt: "jwt",
		...overrides,
	};
}

describe("desktop egress route targets", () => {
	it("routes only nodes the signed-in user owns with a live credential", () => {
		const managed = [
			node({}),
			node({ id: "shared", ownerUserId: null, scope: "org" }),
			node({ id: "someone-else", ownerUserId: "user-2" }),
			node({ id: "no-url", url: " " }),
			node({ id: "no-token", userJwt: null }),
		];
		expect(routableNodes(managed, "user-1")).toEqual([
			{ nodeId: "node-1", token: "jwt", url: "https://node.example:7980" },
		]);
	});

	it("routes nothing while signed out", () => {
		expect(routableNodes([node({})], null)).toEqual([]);
	});
});

describe("model route targets for the user's own computers", () => {
	const computers = [
		{ name: "VPS", token: "vps-token", url: "http://100.64.0.9:7980/" },
		{
			name: "NAS",
			token: " nas-token ",
			url: "http://nas.tailnet.ts.net:7980",
		},
		{ name: "No token", token: null, url: "http://100.64.0.11:7980" },
	];

	it("keys a computer by its address without a trailing slash", () => {
		expect(computerNodeId(" http://100.64.0.9:7980/ ")).toBe(
			"http://100.64.0.9:7980"
		);
		expect(computerNodeId("HTTP://NAS.tailnet.ts.net:7980//")).toBe(
			"http://nas.tailnet.ts.net:7980"
		);
	});

	it("routes nothing until the user chooses a computer", () => {
		expect(modelRouteNodes(computers, [])).toEqual([]);
	});

	it("sends each chosen computer with the model-only scope", () => {
		expect(
			modelRouteNodes(computers, [
				"http://100.64.0.9:7980",
				"http://nas.tailnet.ts.net:7980",
			])
		).toEqual([
			{
				nodeId: "http://100.64.0.9:7980",
				scope: "models",
				token: "vps-token",
				url: "http://100.64.0.9:7980/",
			},
			{
				nodeId: "http://nas.tailnet.ts.net:7980",
				scope: "models",
				token: "nas-token",
				url: "http://nas.tailnet.ts.net:7980",
			},
		]);
	});

	it("skips a chosen computer that has no node token or left the list", () => {
		expect(
			modelRouteNodes(computers, [
				"http://100.64.0.11:7980",
				"http://gone.example:7980",
			])
		).toEqual([]);
	});
});
