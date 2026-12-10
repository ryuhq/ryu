import { describe, expect, it } from "bun:test";
import type { LiteralMessage } from "@ryu/i18n/react";
import {
	computerExplanation,
	computerLabel,
} from "./DesktopRouteSettings-computers.tsx";

const PLACEHOLDER = /\{(\w+)\}/g;

// The catalog lookup is not under test, so this only fills the placeholders.
const tl: LiteralMessage = (source, values) =>
	source.replace(PLACEHOLDER, (_match, name: string) =>
		String((values as Record<string, unknown> | undefined)?.[name] ?? "")
	);

describe("model traffic of your own computers", () => {
	it("shows the link state of a chosen computer, with its latency when known", () => {
		const nodeId = "http://100.64.0.7:7980";
		expect(computerLabel(undefined, tl)).toBe("Connecting…");
		expect(computerLabel({ nodeId, state: "connecting" }, tl)).toBe(
			"Connecting…"
		);
		expect(
			computerLabel({ connectedSinceMs: 1, nodeId, state: "connected" }, tl)
		).toBe("Connected");
		expect(
			computerLabel(
				{ connectedSinceMs: 1, latencyMs: 41.6, nodeId, state: "connected" },
				tl
			)
		).toBe("Connected, 42 ms");
		expect(
			computerLabel({ error: "timed out", nodeId, state: "offline" }, tl)
		).toBe("Not connected");
		expect(computerLabel({ nodeId, state: "unauthorized" }, tl)).toBe(
			"Token refused"
		);
		expect(computerLabel({ nodeId, state: "disabled_by_admin" }, tl)).toBe(
			"Off by admin"
		);
	});

	it("explains a refused token and an admin switch, and nothing while the link is fine", () => {
		const nodeId = "http://100.64.0.7:7980";
		expect(computerExplanation({ nodeId, state: "unauthorized" }, tl)).toBe(
			"That computer refused the node token saved for it. Update the token in the node list."
		);
		expect(
			computerExplanation({ nodeId, state: "disabled_by_admin" }, tl)
		).toBe(
			"Your team admin has turned off local traffic routing on that computer."
		);
		expect(
			computerExplanation(
				{ connectedSinceMs: 1, nodeId, state: "connected" },
				tl
			)
		).toBeUndefined();
		expect(computerExplanation(undefined, tl)).toBeUndefined();
	});
});
