import { describe, expect, it } from "bun:test";
import {
	describeLastRequest,
	providerRouteFor,
} from "./ProviderDesktopRouteSetting.tsx";

describe("provider desktop routes", () => {
	it("offers the Claude route only on the Claude subscription card", () => {
		expect(providerRouteFor("claude-pro-max")).toBe("claude");
		expect(providerRouteFor("anthropic")).toBeUndefined();
		expect(providerRouteFor("openai-codex")).toBeUndefined();
	});

	it("says which path the last request took", () => {
		const counts = { fallback: 0, lastAtMs: 1, refused: 0, router: 0 };
		expect(describeLastRequest({ ...counts, last: "router" })).toBe(
			"The last request left through the routing computer."
		);
		expect(describeLastRequest({ ...counts, last: "fallback" })).toBe(
			"The last request left from this node's own network, because the routing computer was unreachable."
		);
		expect(describeLastRequest({ ...counts, last: "refused" })).toBe(
			"The last request was refused. Nothing left this node."
		);
	});
});
