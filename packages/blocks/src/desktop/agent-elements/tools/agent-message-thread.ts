import { z } from "zod";
import type { AgentMessageContext } from "../types.ts";
import type {
	AgentMessageExchangeEntry,
	AgentPeerConversation,
} from "./agent-message-tool-logic.ts";

// Where the reply to an agent-to-agent message comes from.
//
// Switchboard (`@ryu/agent-comms`) never changes the output of the `agents.send`
// call that the transcript stores, and a reply is one more `agents.send` made by
// the peer in its own conversation. What both ends share is the plugin's stored
// pair history (`thread:<a>|<b>`, the last 12 messages) and the recipient's
// inbox (`inbox:<agent>`, emptied when the recipient's next turn picks its mail
// up). The host reads those two values and hands them over as a snapshot; this
// module turns a stored call plus a snapshot into the state a row shows.

/** One stored message of a pair's history. */
export interface AgentThreadMessage {
	from: string;
	seq: number;
	text: string;
	to: string;
}

/** What the host could read about one pair at one moment. */
export interface AgentThreadSnapshot {
	/** The pair's stored history, oldest first. */
	messages: AgentThreadMessage[];
	/** Ids of this sender's messages that still wait in the peer's inbox. */
	queued: string[];
}

/** Reads the stored history of `self` and `peer`; null when it is not available. */
export type AgentThreadLoader = (
	self: string,
	peer: string
) => Promise<AgentThreadSnapshot | null>;

/** The agent message context plus the host's reader for stored replies. */
export interface AgentMessageThreadContext extends AgentMessageContext {
	loadThread?: AgentThreadLoader;
}

/** The plugin's storage key for a pair's history; the same for both ends. */
export function agentThreadStorageKey(a: string, b: string): string {
	const pair = [a, b].sort().map((id) => encodeURIComponent(id));
	return `thread:${pair[0]}|${pair[1]}`;
}

/** The plugin's storage key for one agent's inbox. */
export function agentInboxStorageKey(agent: string): string {
	return `inbox:${encodeURIComponent(agent)}`;
}

const threadRowSchema = z.object({
	from: z.string(),
	seq: z.number(),
	text: z.string(),
	to: z.string(),
});
const inboxRowSchema = z.object({ from: z.string(), id: z.string() });

function storedRows(raw: string | null | undefined): readonly unknown[] {
	if (!raw) {
		return [];
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		// A half-written value reads as an empty history, as the plugin treats it.
		return [];
	}
}

/** The stored history value as messages, oldest first. Rows that are not
 * messages are dropped. */
export function parseAgentThread(
	raw: string | null | undefined
): AgentThreadMessage[] {
	const messages: AgentThreadMessage[] = [];
	for (const row of storedRows(raw)) {
		const parsed = threadRowSchema.safeParse(row);
		if (parsed.success) {
			messages.push({
				from: parsed.data.from,
				seq: parsed.data.seq,
				text: parsed.data.text,
				to: parsed.data.to,
			});
		}
	}
	return messages.sort((left, right) => left.seq - right.seq);
}

/** Ids of the messages `from` has waiting in an inbox value. Other senders'
 * mail in the same inbox is not kept. */
export function parseAgentInboxIds(
	raw: string | null | undefined,
	from: string
): string[] {
	const ids: string[] = [];
	for (const row of storedRows(raw)) {
		const parsed = inboxRowSchema.safeParse(row);
		if (parsed.success && parsed.data.from === from) {
			ids.push(parsed.data.id);
		}
	}
	return ids;
}

const MESSAGE_ID = /^m(\d+)$/u;

/** The sequence number inside a message id ("m12" is 12); null for anything else. */
export function messageSeq(id: string | undefined): number | null {
	const match = MESSAGE_ID.exec(id ?? "");
	if (!match?.[1]) {
		return null;
	}
	const seq = Number.parseInt(match[1], 10);
	return Number.isSafeInteger(seq) ? seq : null;
}

/**
 * What the peer said back after message `seq`. That is every message from the
 * peer to this sender that follows it and comes before this sender's next
 * message to the same peer, so each reply belongs to exactly one request.
 */
export function repliesFor(
	seq: number,
	self: string,
	peer: string,
	messages: readonly AgentThreadMessage[]
): AgentThreadMessage[] {
	let nextRequest = Number.POSITIVE_INFINITY;
	for (const message of messages) {
		if (
			message.from === self &&
			message.to === peer &&
			message.seq > seq &&
			message.seq < nextRequest
		) {
			nextRequest = message.seq;
		}
	}
	return messages.filter(
		(message) =>
			message.from === peer &&
			message.to === self &&
			message.seq > seq &&
			message.seq < nextRequest
	);
}

/**
 * - `sending` means the call has not finished.
 * - `failed` means refused, errored, or cut off.
 * - `queued` means stored, and still in the recipient's inbox.
 * - `delivered` means stored; nothing more is known (no history, or it is a reply).
 * - `no-reply` means picked up by the recipient, no answer yet, none was asked for.
 * - `waiting` means an answer was asked for and has not come.
 * - `replied` means the answer is in `replies`.
 */
export type AgentExchangeState =
	| "delivered"
	| "failed"
	| "no-reply"
	| "queued"
	| "replied"
	| "sending"
	| "waiting";

export interface AgentExchangeView {
	replies: AgentThreadMessage[];
	state: AgentExchangeState;
}

/** The state of one stored call, given what the host could read about its pair. */
export function exchangeView(
	entry: AgentMessageExchangeEntry,
	self: string,
	snapshot: AgentThreadSnapshot | null | undefined
): AgentExchangeView {
	const { payload } = entry;
	if (entry.delivery !== "sent") {
		return { replies: [], state: entry.delivery };
	}
	if (payload.reply) {
		return {
			replies: [{ from: payload.to, seq: -1, text: payload.reply, to: self }],
			state: "replied",
		};
	}
	const open = payload.expectsReply ? "waiting" : "delivered";
	const seq = messageSeq(payload.id);
	if (!snapshot || seq === null) {
		return { replies: [], state: open };
	}
	const replies = repliesFor(seq, self, payload.to, snapshot.messages);
	if (replies.length > 0) {
		return { replies, state: "replied" };
	}
	if (payload.id && snapshot.queued.includes(payload.id)) {
		return { replies: [], state: "queued" };
	}
	// Once the message has left the 12-message history nothing can be told
	// about it any more, so the row stays on its last certain state.
	if (!snapshot.messages.some((message) => message.seq === seq)) {
		return { replies: [], state: "delivered" };
	}
	if (payload.replyTo) {
		return { replies: [], state: "delivered" };
	}
	return { replies: [], state: payload.expectsReply ? "waiting" : "no-reply" };
}

export interface AgentExchangeRow {
	entry: AgentMessageExchangeEntry;
	peer: string;
	/** The sending agent's id: the host-derived one when the call returned it. */
	self: string;
	view: AgentExchangeView;
}

/** One row per stored call of a run, in the order the peers were first contacted. */
export function exchangeRows(
	peers: readonly AgentPeerConversation[],
	self: string,
	snapshots: ReadonlyMap<string, AgentThreadSnapshot | null>
): AgentExchangeRow[] {
	return peers.flatMap((conversation) =>
		conversation.entries.map((entry) => ({
			entry,
			peer: conversation.peer,
			self: conversation.from ?? self,
			view: exchangeView(
				entry,
				conversation.from ?? self,
				snapshots.get(conversation.peer)
			),
		}))
	);
}

export interface AgentExchangeSummary {
	failed: number;
	/** Rows that can still change: sending, queued, waiting or without a reply. */
	open: number;
	replied: number;
	total: number;
}

export function summarizeExchangeRows(
	rows: readonly AgentExchangeRow[]
): AgentExchangeSummary {
	const summary = { failed: 0, open: 0, replied: 0, total: rows.length };
	for (const row of rows) {
		if (row.view.state === "replied") {
			summary.replied += 1;
		} else if (row.view.state === "failed") {
			summary.failed += 1;
		} else if (row.view.state !== "delivered") {
			summary.open += 1;
		}
	}
	return summary;
}
