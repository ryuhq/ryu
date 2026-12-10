// apps/desktop/src/components/shared-files/ProjectSharedFiles.tsx
//
// The project page's "Shared in chats" tab: every file shared in any chat of
// the project, from the node's list. The chats are the ones the sidebar files
// under the project's folders; the node checks each one with the same rule as
// opening it and leaves out every chat the caller cannot open.

import { useMemo } from "react";
import { useChatHistoryContext } from "@/src/contexts/ChatHistoryContext.tsx";
import { useActiveNode } from "@/src/hooks/useActiveNode.ts";
import { useSharedFileHandlers } from "@/src/hooks/useSharedFileHandlers.ts";
import {
	type ListSharedFiles,
	type SharedFilesResult,
	useSharedFiles,
} from "@/src/hooks/useSharedFiles.ts";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import { MAX_SHARED_FILE_CONVERSATIONS } from "@/src/lib/api/shared-files.ts";
import { projectChats, type SharedFile } from "@/src/lib/shared-files.ts";
import { useWorkspaceStore } from "@/src/store/useWorkspaceStore.ts";
import { SharedFilesView } from "./SharedFilesView.tsx";

/** Fill in the chat title of rows the node sent without one. */
export function withChatTitles(
	files: readonly SharedFile[],
	titles: ReadonlyMap<string, string>
): SharedFile[] {
	return files.map((file) =>
		file.conversationTitle || !titles.has(file.conversationId)
			? file
			: { ...file, conversationTitle: titles.get(file.conversationId) }
	);
}

export function ProjectSharedFiles({
	folder,
	list,
}: {
	folder: string;
	/** The client function; the example data passes its own. */
	list?: ListSharedFiles;
}) {
	const { listConversations } = useChatHistoryContext();
	const workspaceProjects = useWorkspaceStore((state) => state.projects);
	const node = useActiveNode();
	const target = useMemo<ApiTarget>(
		() => ({
			token: node.token ?? null,
			url: node.url,
			userJwt: node.userJwt ?? null,
		}),
		[node.token, node.url, node.userJwt]
	);
	const chats = projectChats(listConversations(), folder, workspaceProjects);
	// The most recent chats first, up to what the node takes in one request.
	const conversationIds = chats
		.slice(0, MAX_SHARED_FILE_CONVERSATIONS)
		.map((chat) => chat.id);
	const titleKey = chats
		.map((chat) => `${chat.id}\u001f${chat.title}`)
		.join("\u001e");
	// Rebuilt only when a chat id or title changes, not on every render.
	const titles = useMemo(
		() => new Map(chats.map((chat) => [chat.id, chat.title])),
		[titleKey]
	);
	const result = useSharedFiles({ conversationIds, list, target });
	const handlers = useSharedFileHandlers(target);
	const files = useMemo(
		() => withChatTitles(result.files, titles),
		[result.files, titles]
	);
	const titled: SharedFilesResult = { ...result, files };
	return (
		<SharedFilesView
			className="h-full p-4"
			handlers={handlers}
			result={titled}
			showChat
		/>
	);
}
