// apps/desktop/src/lib/shared-file-actions.ts
//
// What the Files view does with one listed file: show an image in the
// lightbox, open an artifact or a stored Space file, download it, or jump to
// the message it was shared in. Each action reuses what the chat already
// allows for the same file, with the same limits: a download reads only a
// `data:` or `blob:` address or a stored Space file (through the node's own
// blob route and its access check), never an address an agent chose.

import { safeMediaUrl } from "@ryu/ui/lib/safe-media-url.ts";
import { type SharedFile, sharedFileCategory } from "@/src/lib/shared-files.ts";

/** What a click on a listed file opens. */
export type SharedFileOpenAction =
	| "lightbox"
	| "artifact"
	| "stored-file"
	| "download"
	| "show-in-chat";

/** The address an image thumbnail may draw, or null for an icon. The same
 *  rule the transcript draws images with (`safeMediaUrl`). */
export function sharedFileThumbnailUrl(file: SharedFile): string | null {
	if (!file.url || sharedFileCategory(file) !== "image") {
		return null;
	}
	return safeMediaUrl(file.url);
}

/** True when the bytes can be saved without asking any address but the node. */
export function canDownloadSharedFile(file: SharedFile): boolean {
	if (file.spaceId && file.docId) {
		return true;
	}
	return Boolean(
		file.url && (file.url.startsWith("data:") || file.url.startsWith("blob:"))
	);
}

/** The first thing that works for this file, in the order a person expects. */
export function sharedFileOpenAction(file: SharedFile): SharedFileOpenAction {
	if (sharedFileThumbnailUrl(file)) {
		return "lightbox";
	}
	// An artifact whose body the chat holds opens in its own tab. One that
	// only names a stored file opens that file; anything else is in the chat.
	if (file.artifact?.content) {
		return "artifact";
	}
	if (file.spaceId && file.docId) {
		return "stored-file";
	}
	if (canDownloadSharedFile(file)) {
		return "download";
	}
	return "show-in-chat";
}

export interface SharedFileDownloadDeps {
	/** `blobFromFileUrl` of the file card: data and blob addresses only. */
	blobFromUrl: (url: string) => Promise<Blob | null>;
	/** `fetchSpaceFileBlob` bound to the chat's node. */
	fetchStored: (spaceId: string, docId: string) => Promise<Blob>;
	/** `saveBlobAs` of the file card: a bare name, a neutral type. */
	save: (blob: Blob, name: string) => unknown;
}

/** Save a listed file. Resolves false when there was nothing to save. */
export async function downloadSharedFile(
	file: SharedFile,
	deps: SharedFileDownloadDeps
): Promise<boolean> {
	if (!canDownloadSharedFile(file)) {
		return false;
	}
	let blob: Blob | null = null;
	try {
		blob =
			file.spaceId && file.docId
				? await deps.fetchStored(file.spaceId, file.docId)
				: file.url
					? await deps.blobFromUrl(file.url)
					: null;
	} catch {
		blob = null;
	}
	if (!blob) {
		return false;
	}
	deps.save(blob, file.name);
	return true;
}

export interface ShowInChatDeps {
	/** Opens or focuses the chat tab. */
	openChat: (conversationId: string, title?: string) => void;
	requestScrollToMessage: (conversationId: string, messageId: string) => void;
	/** `routeEntityOpen` for the chat: `focused` means another window has it. */
	routeOpen: (
		conversationId: string,
		messageId: string
	) => Promise<string | undefined>;
	/** Scroll a chat already on screen (the `ryu:scroll-to-message` event). */
	scrollOnScreen: (messageId: string) => void;
}

/**
 * Jump to the message a file was shared in, the way the sidebar's search
 * results do: focus the window that owns the chat, else open its tab here and
 * queue the scroll.
 */
export async function showSharedFileInChat(
	file: SharedFile,
	deps: ShowInChatDeps
): Promise<void> {
	const action = await deps
		.routeOpen(file.conversationId, file.messageId)
		.catch(() => undefined);
	if (action === "focused") {
		return;
	}
	deps.openChat(file.conversationId, file.conversationTitle);
	deps.requestScrollToMessage(file.conversationId, file.messageId);
	deps.scrollOnScreen(file.messageId);
}
