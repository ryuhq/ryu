import {
	type AgentThreadLoader,
	type AgentThreadSnapshot,
	agentInboxStorageKey,
	agentThreadStorageKey,
	parseAgentInboxIds,
	parseAgentThread,
} from "@ryu/blocks/desktop/agent-elements/tools/agent-message-thread.ts";
import type { ApiTarget } from "./api/client.ts";
import { pluginHostInvoke } from "./api/plugins-host-bridge.ts";

// The reader behind the agent message rows in the transcript.
//
// A reply to an agent-to-agent message never changes the stored `agents.send`
// call, so the row reads the pair's history from Switchboard's own storage. Core
// serves a plugin's stored values to the signed-in user of this app through the
// app host bridge (`POST /api/plugins/:id/host`, method `storage.get`), gated on
// the plugin being enabled and holding `storage:kv`. Nothing is written.

/** The plugin whose storage holds the inboxes and pair histories. */
export const AGENT_COMMS_PLUGIN_ID = "@ryu/agent-comms";

/** Reads one stored value of the plugin; null when the key is not set. */
export type AgentCommsStorageRead = (key: string) => Promise<string | null>;

/**
 * What can be read about the pair right now: its history, and which of this
 * sender's messages still wait in the peer's inbox. Null when the read fails
 * (plugin switched off, not allowed, computer not reachable): the row then
 * keeps the state the stored call itself proves.
 */
export async function readAgentThread(
	read: AgentCommsStorageRead,
	self: string,
	peer: string
): Promise<AgentThreadSnapshot | null> {
	try {
		const [history, inbox] = await Promise.all([
			read(agentThreadStorageKey(self, peer)),
			read(agentInboxStorageKey(peer)),
		]);
		return {
			messages: parseAgentThread(history),
			queued: parseAgentInboxIds(inbox, self),
		};
	} catch {
		return null;
	}
}

/** The transcript's reader for one computer's Switchboard storage. */
export function agentThreadLoader(target: ApiTarget): AgentThreadLoader {
	const read: AgentCommsStorageRead = async (key) => {
		const value = await pluginHostInvoke(
			target,
			AGENT_COMMS_PLUGIN_ID,
			"storage.get",
			{ key }
		);
		return typeof value === "string" ? value : null;
	};
	return (self, peer) => readAgentThread(read, self, peer);
}
