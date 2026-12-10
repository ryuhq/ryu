// apps/desktop/src/components/chat/use-thread-tree.ts
//
// The nest a thread sits in, loaded from Core and kept fresh while the
// Sessions panel shows it. The panel used to load the tree once, when it
// opened; a session that started, finished or failed after that stayed stale
// until the panel was closed and opened again. Now the tree is asked for again
// while the panel is open: every few seconds while a thread of the nest runs
// or waits, at a slow pace once all have settled, and not at all while the
// window is hidden.

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import {
	fetchThreadSessions,
	fetchThreadTree,
	type ThreadTree,
} from "@/src/lib/api/hierarchy.ts";
import {
	LIVE_REFRESH_MS,
	SETTLED_REFRESH_MS,
	sameThreadTree,
	treeRefreshDelay,
} from "@/src/lib/subagent-graph-layout.ts";
import { treeFromSessions } from "@/src/lib/subagent-tree.ts";
import type { Conversation } from "@/types/chat.ts";

/**
 * The nest `conversation` sits in. A Core that predates the tree route (or
 * does not admit it yet) still lists the sessions the thread spawned, so the
 * answer falls back to that one level.
 */
export async function loadThreadTree(
	target: ApiTarget,
	conversation: Conversation
): Promise<ThreadTree> {
	try {
		return await fetchThreadTree(target, conversation.id);
	} catch {
		const sessions = await fetchThreadSessions(target, conversation.id);
		const self = {
			agent_id: conversation.agentId ?? null,
			id: conversation.id,
			message_count: conversation.messages.length,
			run_status: conversation.runStatus ?? null,
			thread_role: conversation.hierarchy?.role,
			title: conversation.title,
			updated_at: conversation.updatedAt,
		};
		return { nodes: treeFromSessions(self, sessions), truncated: false };
	}
}

export interface ThreadTreeState {
	/** What the last load failed with, or null after a load that worked. */
	error: { cause: unknown } | null;
	/** Null until the first answer. */
	tree: ThreadTree | null;
}

/**
 * The tree of the open thread. It loads when `open` turns true and reloads on
 * its own for as long as `open` stays true.
 */
export function useThreadTree({
	conversation,
	open,
	target,
}: {
	conversation: Conversation;
	/** Whether the Sessions panel is showing. */
	open: boolean;
	target: ApiTarget;
}): ThreadTreeState {
	const [state, setState] = useState<ThreadTreeState>({
		error: null,
		tree: null,
	});
	// A reload reads the thread as it is then, not as it was when the panel opened.
	const latest = useRef({ conversation, target });
	latest.current = { conversation, target };
	// Only the newest answer counts: an older one may arrive after it.
	const request = useRef(0);

	/** Load once. Answers how long to wait before the next load. */
	const load = useCallback(async (): Promise<number> => {
		request.current += 1;
		const mine = request.current;
		try {
			const tree = await loadThreadTree(
				latest.current.target,
				latest.current.conversation
			);
			if (mine === request.current) {
				// An answer that changed nothing keeps the tree it had, so nothing redraws.
				setState((previous) =>
					previous.error === null &&
					previous.tree &&
					sameThreadTree(previous.tree, tree)
						? previous
						: { error: null, tree }
				);
			}
			return treeRefreshDelay(tree.nodes);
		} catch (cause) {
			if (mine === request.current) {
				setState((previous) => ({
					error: { cause },
					tree: previous.tree,
				}));
			}
			return SETTLED_REFRESH_MS;
		}
	}, []);

	const conversationId = conversation.id;
	useEffect(() => {
		if (!(open && conversationId)) {
			return;
		}
		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const run = async () => {
			// A hidden window shows nothing, so it asks for nothing.
			const delay = document.hidden ? LIVE_REFRESH_MS : await load();
			if (!stopped) {
				timer = setTimeout(run, delay);
			}
		};
		void run();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	}, [conversationId, load, open]);

	return state;
}
