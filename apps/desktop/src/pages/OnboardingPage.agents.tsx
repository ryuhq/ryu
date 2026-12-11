import { track } from "@/src/lib/analytics.ts";
import { fetchAgentCatalog } from "@/src/lib/api/agents.ts";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import { isUnauthorized } from "./OnboardingPage.local-stack.ts";

// Core checks PATH once per agent; the bound covers a slow or busy node.
export const AGENT_CATALOG_TIMEOUT_MS = 60 * 1000;

/**
 * Read the node's agent catalog once, silently, while the local setup shows
 * "Looking for agents on your system…".
 *
 * Onboarding asks nothing about agents and adds none: the answer is not shown,
 * and nothing is installed because a CLI was found on the machine. A bot's
 * provider is chosen in the bot editor, which reads the same catalog again.
 * The read stays because it is the first authorized catalog call a new node
 * gets: when it fails, onboarding goes on without a notice (there is nothing
 * left to ask) and the reason is recorded, so a node whose token is not
 * accepted yet still shows up in analytics.
 *
 * Resolves to whether the catalog answered. Never throws.
 */
export async function detectOnboardingAgents(
	target: ApiTarget
): Promise<boolean> {
	try {
		// `versions: false`: detection is a PATH check, so it skips the npm
		// lookup per agent that the versioned catalog makes.
		await fetchAgentCatalog(
			target,
			AbortSignal.timeout(AGENT_CATALOG_TIMEOUT_MS),
			{ versions: false }
		);
		return true;
	} catch (err) {
		track({
			event: "onboarding_agent_catalog_failed",
			reason: failReason(err),
		});
		return false;
	}
}

/** Why the catalog call failed, as one of the analytics enum's literals. */
export function failReason<TError>(
	err: TError
): "unauthorized" | "timeout" | "unreachable" {
	if (isUnauthorized(err)) {
		return "unauthorized";
	}
	if (
		err instanceof Error &&
		(err.name === "TimeoutError" || /timed? ?out/i.test(err.message))
	) {
		return "timeout";
	}
	return "unreachable";
}
