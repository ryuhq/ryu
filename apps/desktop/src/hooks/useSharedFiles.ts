// apps/desktop/src/hooks/useSharedFiles.ts
//
// The files shared in a set of chats, for the Files view: the node's list,
// one page at a time, merged with the files of the messages the chat page
// already holds (a file just sent is on screen before the node lists it).
//
// A node without the list route still serves a single chat from the messages
// on screen (`localFiles`). A caller with no messages of its own (a project's
// Files tab) gets `unsupported` instead and says so.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import {
	isSharedFilesRouteMissing,
	type ListSharedFilesInput,
	listSharedFiles,
	type SharedFilesPage,
} from "@/src/lib/api/shared-files.ts";
import { mergeSharedFiles, type SharedFile } from "@/src/lib/shared-files.ts";

export type SharedFilesStatus = "loading" | "ready" | "error" | "unsupported";

export interface SharedFilesResult {
	/** The node's error text, when `status` is `error`. */
	error?: string;
	files: SharedFile[];
	hasMore: boolean;
	loadingMore: boolean;
	loadMore: () => void;
	retry: () => void;
	/** `local` when the list comes from the messages on screen only. */
	source: "local" | "node";
	status: SharedFilesStatus;
}

export type ListSharedFiles = (
	target: ApiTarget,
	input: ListSharedFilesInput
) => Promise<SharedFilesPage>;

interface LoadState {
	error?: string;
	files: SharedFile[];
	loadingMore: boolean;
	nextCursor: string | null;
	source: "local" | "node";
	status: SharedFilesStatus;
}

const INITIAL: LoadState = {
	files: [],
	loadingMore: false,
	nextCursor: null,
	source: "node",
	status: "loading",
};

function errorText(error: unknown): string | undefined {
	return error instanceof Error ? error.message : undefined;
}

export function useSharedFiles({
	conversationIds,
	list = listSharedFiles,
	localFiles,
	target,
}: {
	conversationIds: readonly string[];
	/** The client function; tests and the example data pass their own. */
	list?: ListSharedFiles;
	/** Files read from the messages on screen, for a single chat. */
	localFiles?: readonly SharedFile[];
	target: ApiTarget | null;
}): SharedFilesResult {
	const [state, setState] = useState<LoadState>(INITIAL);
	const [attempt, setAttempt] = useState(0);
	const idsKey = conversationIds.join("\u001f");
	const ids = useMemo(() => (idsKey ? idsKey.split("\u001f") : []), [idsKey]);
	const hasLocal = localFiles !== undefined;
	// Bumped by every first load, so an answer for an older list is dropped.
	// New local messages change no dependency, so they never refetch.
	const generation = useRef(0);

	useEffect(() => {
		const current = ++generation.current;
		const controller = new AbortController();
		if (!target || ids.length === 0) {
			// Nothing to ask: the files on screen, if the caller has any.
			setState({
				...INITIAL,
				source: hasLocal ? "local" : "node",
				status: "ready",
			});
			return () => controller.abort();
		}
		setState(INITIAL);
		list(target, { conversationIds: ids, signal: controller.signal })
			.then((page) => {
				if (generation.current !== current) {
					return;
				}
				setState({
					files: page.files,
					loadingMore: false,
					nextCursor: page.nextCursor,
					source: "node",
					status: "ready",
				});
			})
			.catch((error: unknown) => {
				if (generation.current !== current || controller.signal.aborted) {
					return;
				}
				if (isSharedFilesRouteMissing(error)) {
					setState({
						...INITIAL,
						source: "local",
						status: hasLocal ? "ready" : "unsupported",
					});
					return;
				}
				setState({ ...INITIAL, error: errorText(error), status: "error" });
			});
		return () => controller.abort();
	}, [attempt, hasLocal, ids, list, target]);

	const loadMore = useCallback(() => {
		const cursor = state.nextCursor;
		if (!(target && cursor) || state.loadingMore) {
			return;
		}
		const current = generation.current;
		setState((previous) => ({ ...previous, loadingMore: true }));
		list(target, { conversationIds: ids, cursor })
			.then((page) => {
				if (generation.current !== current) {
					return;
				}
				setState((previous) => ({
					...previous,
					files: mergeSharedFiles(previous.files, page.files),
					loadingMore: false,
					nextCursor: page.nextCursor,
				}));
			})
			.catch((error: unknown) => {
				if (generation.current !== current) {
					return;
				}
				setState((previous) => ({
					...previous,
					error: errorText(error),
					loadingMore: false,
				}));
			});
	}, [ids, list, state.loadingMore, state.nextCursor, target]);

	const retry = useCallback(() => setAttempt((value) => value + 1), []);

	const files = useMemo(
		() =>
			state.source === "local"
				? [...(localFiles ?? [])]
				: mergeSharedFiles(state.files, localFiles ?? []),
		[localFiles, state.files, state.source]
	);

	return {
		error: state.error,
		files,
		hasMore: state.source === "node" && state.nextCursor !== null,
		loadingMore: state.loadingMore,
		loadMore,
		retry,
		source: state.source,
		status: state.status,
	};
}
