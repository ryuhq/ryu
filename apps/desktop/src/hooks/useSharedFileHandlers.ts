// apps/desktop/src/hooks/useSharedFileHandlers.ts
//
// The app wiring behind the Files view's actions: open an artifact or a stored
// Space file in a tab, download through the file card's own helpers, and jump
// to the message a file was shared in. The rules are in
// lib/shared-file-actions.ts; this hook only binds them to the tabs, the
// artifact store and the chat's node.

import {
	blobFromFileUrl,
	saveBlobAs,
} from "@ryu/blocks/desktop/agent-elements/file-card-download.ts";
import { useCallback, useMemo } from "react";
import { useTabSelector } from "@/src/contexts/TabsContext.tsx";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import { fetchSpaceFileBlob } from "@/src/lib/api/spaces.ts";
import {
	downloadSharedFile,
	sharedFileOpenAction,
	showSharedFileInChat,
} from "@/src/lib/shared-file-actions.ts";
import type { SharedFile } from "@/src/lib/shared-files.ts";
import {
	conversationEntityKey,
	routeEntityOpen,
} from "@/src/lib/window-routing.ts";
import { useArtifactStore } from "@/src/store/useArtifactStore.ts";

export interface SharedFileHandlers {
	onDownload: (file: SharedFile) => void;
	/** Open a file that is not an image (images open in the view's lightbox). */
	onOpen: (file: SharedFile) => void;
	onShowInChat: (file: SharedFile) => void;
}

export function useSharedFileHandlers(target: ApiTarget): SharedFileHandlers {
	const openTab = useTabSelector((state) => state.openTab);
	const requestScrollToMessage = useTabSelector(
		(state) => state.requestScrollToMessage
	);

	const onShowInChat = useCallback(
		(file: SharedFile) => {
			void showSharedFileInChat(file, {
				openChat: (conversationId, title) =>
					openTab("/chat", { conversationId, title }),
				requestScrollToMessage,
				routeOpen: (conversationId, messageId) =>
					routeEntityOpen(conversationEntityKey(conversationId), {
						messageId,
					}),
				scrollOnScreen: (messageId) =>
					window.dispatchEvent(
						new CustomEvent("ryu:scroll-to-message", { detail: { messageId } })
					),
			});
		},
		[openTab, requestScrollToMessage]
	);

	const onDownload = useCallback(
		(file: SharedFile) => {
			void downloadSharedFile(file, {
				blobFromUrl: (url) => blobFromFileUrl(url),
				fetchStored: (spaceId, docId) =>
					fetchSpaceFileBlob(target, spaceId, docId),
				save: (blob, name) => saveBlobAs(blob, name),
			});
		},
		[target]
	);

	const onOpen = useCallback(
		(file: SharedFile) => {
			switch (sharedFileOpenAction(file)) {
				case "artifact": {
					const { artifact } = file;
					if (artifact) {
						useArtifactStore.getState().put(artifact);
						openTab(`/artifact/${artifact.id}`, {
							icon: { id: "hugeicons:browser", kind: "icon" },
							title: artifact.title,
						});
					}
					return;
				}
				case "stored-file":
					openTab(`/spaces/${file.spaceId}/file/${file.docId}`, {
						title: file.name,
					});
					return;
				case "download":
					onDownload(file);
					return;
				default:
					onShowInChat(file);
			}
		},
		[onDownload, onShowInChat, openTab]
	);

	return useMemo(
		() => ({ onDownload, onOpen, onShowInChat }),
		[onDownload, onOpen, onShowInChat]
	);
}
