import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	type AgentMessageThreadContext,
	type AgentThreadLoader,
	type AgentThreadSnapshot,
	exchangeRows,
	summarizeExchangeRows,
} from "./agent-message-thread.ts";
import type { AgentPeerConversation } from "./agent-message-tool-logic.ts";

/** How often an open row looks for its reply while the chat is on screen. */
const POLL_INTERVAL_MS = 20_000;
/** A run older than this is read once and on request, not on a timer. */
const POLL_WINDOW_MS = 30 * 60_000;
const NO_SNAPSHOTS: ReadonlyMap<string, AgentThreadSnapshot | null> = new Map();

export interface AgentThreadPair {
	peer: string;
	self: string;
}

/**
 * The stored history of each pair of a run, read through the host's loader:
 * once on mount, again whenever `refreshKey` changes (the turn ended), and
 * when `refresh` is called. A pair whose read fails maps to null, which the
 * rows show as plain "Delivered".
 */
export function useAgentThreads({
	loadThread,
	pairs,
	refreshKey,
}: {
	loadThread: AgentThreadLoader | undefined;
	pairs: readonly AgentThreadPair[];
	refreshKey?: string;
}) {
	const [snapshots, setSnapshots] = useState(NO_SNAPSHOTS);
	const [loading, setLoading] = useState(false);
	const latest = useRef(0);
	const pairKey = pairs.map((pair) => `${pair.self}>${pair.peer}`).join("\n");
	const pairsRef = useRef(pairs);
	pairsRef.current = pairs;

	const refresh = useCallback(async () => {
		const wanted = pairsRef.current;
		if (!loadThread || wanted.length === 0) {
			return;
		}
		latest.current += 1;
		const request = latest.current;
		setLoading(true);
		const loaded = await Promise.all(
			wanted.map(async (pair) => {
				try {
					return [pair.peer, await loadThread(pair.self, pair.peer)] as const;
				} catch {
					return [pair.peer, null] as const;
				}
			})
		);
		// A slower, older read must not overwrite a newer one, and a read that
		// ends after the unmount (latest was bumped there) is dropped.
		if (request !== latest.current) {
			return;
		}
		setSnapshots(new Map(loaded));
		setLoading(false);
	}, [loadThread]);

	// pairKey and refreshKey are the reload triggers; refresh itself reads the
	// pairs from a ref, so it stays stable while the transcript streams.
	useEffect(() => {
		refresh();
		return () => {
			latest.current += 1;
		};
	}, [refresh, pairKey, refreshKey]);

	return { loading, refresh, snapshots };
}

/** Calls `refresh` on a timer while `enabled` and the page is on screen. */
export function useAgentThreadPolling(
	refresh: () => void,
	enabled: boolean
): void {
	useEffect(() => {
		if (!enabled) {
			return;
		}
		const timer = setInterval(() => {
			if (document.visibilityState === "visible") {
				refresh();
			}
		}, POLL_INTERVAL_MS);
		return () => clearInterval(timer);
	}, [enabled, refresh]);
}

/**
 * Everything the "Messaged N agents" line needs about its run: one row per
 * call with its state and replies, the counts, and the reader for new replies.
 */
export function useAgentMessageRun({
	chatStatus,
	context,
	peers,
	sentAt,
}: {
	chatStatus?: string;
	context?: AgentMessageThreadContext;
	peers: readonly AgentPeerConversation[];
	sentAt?: Date;
}) {
	const self = context?.current?.id ?? "agent";
	const loadThread = context?.loadThread;
	const pairs = useMemo(
		() =>
			peers
				.filter((conversation) => conversation.delivery !== "sending")
				.map((conversation) => ({
					peer: conversation.peer,
					self: conversation.from ?? self,
				})),
		[peers, self]
	);
	const { loading, refresh, snapshots } = useAgentThreads({
		loadThread,
		pairs,
		refreshKey: chatStatus,
	});
	const rows = useMemo(
		() => exchangeRows(peers, self, snapshots),
		[peers, self, snapshots]
	);
	const summary = useMemo(() => summarizeExchangeRows(rows), [rows]);
	const canRefresh = Boolean(loadThread) && summary.open > 0;
	useAgentThreadPolling(
		refresh,
		canRefresh &&
			chatStatus !== "streaming" &&
			isWithinPollWindow(sentAt, Date.now())
	);
	return { canRefresh, loading, refresh, rows, summary };
}

/** Whether a run sent at `sentAt` is recent enough to keep looking for replies. */
export function isWithinPollWindow(
	sentAt: Date | undefined,
	now: number
): boolean {
	const sent = sentAt?.getTime();
	return (
		sent !== undefined &&
		Number.isFinite(sent) &&
		now - sent < POLL_WINDOW_MS &&
		now - sent > -POLL_WINDOW_MS
	);
}
