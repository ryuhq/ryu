// Fixture hooks for the Routines page proof: agents with avatars, a node at
// this page's origin and the chats routines can append to. The proof's Vite
// config aliases the production hooks here so no Core is needed. Every value
// the page's module graph imports from the aliased modules is exported here;
// a missing one stops the browser from loading the page at all.
import type { ReactNode } from "react";
import type { AgentSummary } from "@/src/lib/api/agents.ts";
import type { Node } from "@/src/store/useNodeStore.ts";
import type { Conversation } from "@/types/chat.ts";

function agent(id: string, name: string, emoji: string): AgentSummary {
	return {
		avatarGlyph: { kind: "emoji", emoji },
		avatarUrl: null,
		builtIn: false,
		createdAt: null,
		description: null,
		engine: null,
		id,
		installed: null,
		installHint: null,
		latestVersion: null,
		lifecycleStatus: "active",
		locked: false,
		model: null,
		name,
		recommended: false,
		safetyProfile: "autonomous",
		systemPrompt: null,
		title: "",
		transport: null,
		version: "1.0.0",
		versionStatus: null,
	};
}

const fixtureAgents: AgentSummary[] = [
	agent("agent-research", "Research Desk", "🔎"),
	agent("agent-release", "Release Watch", "🚀"),
	agent("agent-ops", "Ops Helper", "🛠"),
];

const createdAt = Date.parse("2026-11-20T07:00:00.000Z");
const fixtureConversations: Conversation[] = [
	{
		agentId: "agent-research",
		createdAt,
		id: "chat-research-brief",
		messageCount: 8,
		messages: [],
		title: "Morning briefs",
		updatedAt: createdAt,
	},
	{
		agentId: "agent-release",
		createdAt: createdAt - 60_000,
		id: "chat-release-notes",
		messageCount: 4,
		messages: [],
		title: "Release notes",
		updatedAt: createdAt - 60_000,
	},
];

const openedChats: string[] = [];
Reflect.set(window, "__routinesHubOpenedChats", openedChats);

export function useActiveNode(): Node {
	return {
		name: "routines-fixture",
		token: null,
		url: window.location.origin,
		userJwt: null,
	};
}

export function useAgents() {
	return { agents: fixtureAgents };
}

/** TabsContext's per-tab chat history boundary imports this; the fixture has
 * one chat list, so the provider only passes its children through. */
export function ChatHistoryProvider({ children }: { children: ReactNode }) {
	return children;
}

export function useChatHistoryContext() {
	return {
		conversations: fixtureConversations,
		setActiveConversationId: (id: string | null) => {
			if (id) {
				openedChats.push(id);
			}
		},
	};
}
