// apps/desktop/src/lib/routines/editor-seed.ts
//
// What the one routine editor starts with, and the agents its picker offers.
// The rule both functions keep: the dialog never shows one agent and saves
// for another. The picker's value is always the draft's agent, so an agent the
// picker cannot offer is never taken silently: the picker starts empty and
// the user picks.

export interface RoutineAgentOption {
	id: string;
	name: string;
}

export interface RoutineEditorSeed {
	agentId?: string;
	/** Start with this chat as the persistent destination. */
	conversationId?: string;
}

export interface SeedContext {
	/** The picker's agents; absent when the editor has no picker. */
	agents?: readonly RoutineAgentOption[];
	/** Known chats, to check that a seeded chat belongs to the seeded agent. */
	conversations: readonly { agentId?: string | null; id: string }[];
	/** The agent of an editor without a picker (the agent's own Triggers tab). */
	fixedAgentId?: string;
}

/**
 * The agent a new routine starts on. With a picker, a seeded agent counts only
 * when the picker offers it; otherwise the picker starts empty (`""`). With no
 * seed the picker starts on its first agent, which is the one it shows.
 */
export function seedAgentId(
	seed: RoutineEditorSeed,
	{ agents, fixedAgentId }: Pick<SeedContext, "agents" | "fixedAgentId">
): string {
	if (fixedAgentId) {
		return fixedAgentId;
	}
	const seeded = seed.agentId;
	if (!agents) {
		return seeded ?? "";
	}
	if (seeded !== undefined) {
		return agents.some((agent) => agent.id === seeded) ? seeded : "";
	}
	return agents[0]?.id ?? "";
}

/**
 * The persistent chat a new routine starts on: the seeded chat, but only when
 * it is a chat of the agent the routine starts on. A chat of another agent, or
 * of an agent the picker dropped, is not carried over.
 */
export function seedConversationId(
	seed: RoutineEditorSeed,
	agentId: string,
	conversations: SeedContext["conversations"]
): string {
	const seeded = seed.conversationId;
	if (!(seeded && agentId)) {
		return "";
	}
	const chat = conversations.find((item) => item.id === seeded);
	return chat?.agentId === agentId ? seeded : "";
}

/**
 * The picker's options for a draft: its agents, plus the draft's own agent
 * when the list lacks it (a routine of an agent that is no longer active), so
 * the picker shows the agent the save is for. `nameOf` names such an agent.
 */
export function agentOptionsFor(
	agents: readonly RoutineAgentOption[],
	draftAgentId: string,
	nameOf?: (agentId: string) => string | undefined
): readonly RoutineAgentOption[] {
	if (!draftAgentId || agents.some((agent) => agent.id === draftAgentId)) {
		return agents;
	}
	return [
		{ id: draftAgentId, name: nameOf?.(draftAgentId) ?? draftAgentId },
		...agents,
	];
}
