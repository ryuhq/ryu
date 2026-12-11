// apps/desktop/src/lib/api/agent-catalog-policy.ts
//
// Which catalog agents the organization blocks on a node. Core sends
// `policy_blocked` on every row of `GET /api/agents/catalog`, and folds it
// into `available` too, so a blocked agent already reads as not available.
// `fetchAgentCatalog` in `agents.ts` drops the flag itself; this reader
// keeps it, so a row can say "Blocked by your organization" instead of "Not
// available on this computer". It asks for the catalog without versions, which
// is a local read on the node, and it only reads: it cannot change the node.

import { z } from "zod";
import { type ApiTarget, request } from "@/src/lib/api/client.ts";

const policyRowSchema = z
	.object({
		id: z.string(),
		policy_blocked: z.union([z.boolean(), z.null()]).optional(),
	})
	.passthrough();

const policyResponseSchema = z
	.object({ agents: z.array(policyRowSchema).optional() })
	.passthrough();

/** The ids of the catalog agents this node's organization policy blocks. */
export async function fetchPolicyBlockedAgentIds(
	target: ApiTarget,
	signal?: AbortSignal
): Promise<Set<string>> {
	const json = await request(
		target,
		"/api/agents/catalog?versions=0",
		signal ? { signal } : undefined,
		policyResponseSchema
	);
	const blocked = new Set<string>();
	for (const agent of json.agents ?? []) {
		if (agent.policy_blocked === true) {
			blocked.add(agent.id);
		}
	}
	return blocked;
}
