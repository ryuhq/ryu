// apps/desktop/src/lib/shared-files.ts
//
// The files shared in a chat, as the Files view lists them: attachments the
// people sent, files and images the agents sent or generated, and the
// artifacts the agents created. Pure rules only: the row shape, the kind
// filters, the search, sorting and merging. Reading rows out of chat messages
// is in shared-files-messages.ts.

import {
	fileExtension,
	isTextLikeFile,
	previewImageMime,
} from "@ryu/blocks/desktop/agent-elements/file-card-logic.ts";
import type { Artifact } from "@/src/lib/artifacts.ts";
import { folderKey } from "@/src/lib/folder-path.ts";

/** Where a listed file came from. */
export type SharedFileOrigin = "attachment" | "generated" | "artifact";

/** The kind filters of the Files view. */
export type SharedFileFilter = "all" | "images" | "documents" | "other";

/** The group a file is filtered and drawn under. */
export type SharedFileCategory = "image" | "document" | "other";

/** Who posted a file. A missing name means the caller shows its own label. */
export interface SharedFilePoster {
	id?: string;
	kind: "agent" | "user";
	name?: string;
}

export interface SharedFile {
	/** Agent artifact as the chat holds it, when it was read from a message. */
	artifact?: Artifact;
	conversationId: string;
	conversationTitle?: string;
	/** Unix ms the message was sent, when known. */
	createdAt?: number;
	/** Stored Space document id, set together with `spaceId`. */
	docId?: string;
	/** `<conversationId>:<messageId>:<partIndex>`, the same id Core lists. */
	id: string;
	mediaType?: string;
	messageId: string;
	name: string;
	origin: SharedFileOrigin;
	postedBy: SharedFilePoster;
	size?: number;
	/** Stored Space id, set together with `docId`. */
	spaceId?: string;
	/** A `data:`, `blob:` or `https:` address. Never a node path. */
	url?: string;
}

/** The id one message part is listed under, here and in Core. A legacy
 *  attachment (outside the parts) uses `attachment-<index>` as its part. */
export function sharedFileId(
	conversationId: string,
	messageId: string,
	partIndex: number | string
): string {
	return `${conversationId}:${messageId}:${partIndex}`;
}

/** URL schemes a listed file may carry. Anything else is dropped. */
export function isListableFileUrl(url: string): boolean {
	return (
		url.startsWith("data:") ||
		url.startsWith("blob:") ||
		url.startsWith("https://")
	);
}

const DOCUMENT_EXTENSIONS = new Set([
	"pdf",
	"doc",
	"docx",
	"odt",
	"rtf",
	"xls",
	"xlsx",
	"ods",
	"csv",
	"ppt",
	"pptx",
	"odp",
	"key",
	"pages",
	"numbers",
	"epub",
]);

const DOCUMENT_MIME_PARTS = [
	"pdf",
	"msword",
	"officedocument",
	"opendocument",
	"rtf",
	"csv",
	"epub",
];

/** Images, documents (office, PDF, text, created pages) or anything else. */
export function sharedFileCategory(
	file: Pick<SharedFile, "mediaType" | "name" | "origin">
): SharedFileCategory {
	const mime = file.mediaType?.toLowerCase() ?? "";
	if (mime.startsWith("image/") || previewImageMime(file.name, mime || null)) {
		return "image";
	}
	if (
		DOCUMENT_MIME_PARTS.some((part) => mime.includes(part)) ||
		DOCUMENT_EXTENSIONS.has(fileExtension(file.name)) ||
		isTextLikeFile(file.name, mime || null)
	) {
		return "document";
	}
	// A created page, diagram or table without a type reads as a document.
	return file.origin === "artifact" && !mime ? "document" : "other";
}

/** True when the file belongs under the chosen kind filter. */
export function matchesSharedFileFilter(
	file: SharedFile,
	filter: SharedFileFilter
): boolean {
	if (filter === "all") {
		return true;
	}
	const category = sharedFileCategory(file);
	return filter === "images"
		? category === "image"
		: filter === "documents"
			? category === "document"
			: category === "other";
}

/** Search by file name, by who posted it and by the chat it came from. */
export function matchesSharedFileQuery(
	file: SharedFile,
	query: string
): boolean {
	const needle = query.trim().toLocaleLowerCase();
	if (!needle) {
		return true;
	}
	return [file.name, file.postedBy.name, file.conversationTitle].some(
		(value) => value?.toLocaleLowerCase().includes(needle) ?? false
	);
}

/** Newest first. Files without a date go last, in the order they came. */
export function sortSharedFilesNewestFirst(
	files: readonly SharedFile[]
): SharedFile[] {
	return files
		.map((file, index) => ({ file, index }))
		.sort((a, b) => {
			const left = a.file.createdAt;
			const right = b.file.createdAt;
			if (left === right || (left === undefined && right === undefined)) {
				return a.index - b.index;
			}
			if (left === undefined) {
				return 1;
			}
			if (right === undefined) {
				return -1;
			}
			return right - left;
		})
		.map(({ file }) => file);
}

/** One list from several sources: the first copy of an id wins. */
export function mergeSharedFiles(
	...lists: ReadonlyArray<readonly SharedFile[]>
): SharedFile[] {
	const seen = new Map<string, SharedFile>();
	for (const list of lists) {
		for (const file of list) {
			if (!seen.has(file.id)) {
				seen.set(file.id, file);
			}
		}
	}
	return [...seen.values()];
}

/** The files a filter and a search leave, newest first. */
export function visibleSharedFiles(
	files: readonly SharedFile[],
	filter: SharedFileFilter,
	query: string
): SharedFile[] {
	return sortSharedFilesNewestFirst(
		files.filter(
			(file) =>
				matchesSharedFileFilter(file, filter) &&
				matchesSharedFileQuery(file, query)
		)
	);
}

/** The chat fields the project tab reads. */
export interface ProjectChat {
	archived?: boolean;
	folderPath?: string | null;
	id: string;
	lastMessageAt?: number;
	title?: string;
	updatedAt: number;
}

/**
 * The chats of the project rooted at `folder`, most recent first: every chat
 * filed under one of the project's folders (a workspace project can hold
 * several), archived ones too, since their files were shared all the same.
 * Folders compare by `folderKey`, the same rule the sidebar buckets by.
 */
export function projectChats<Chat extends ProjectChat>(
	chats: readonly Chat[],
	folder: string,
	workspaceProjects: ReadonlyArray<{ folders: readonly string[] }> = []
): Chat[] {
	const key = folderKey(folder);
	const project = workspaceProjects.find((candidate) =>
		candidate.folders.some((path) => folderKey(path) === key)
	);
	const keys = new Set((project?.folders ?? [folder]).map(folderKey));
	const stamp = (chat: Chat) => chat.lastMessageAt ?? chat.updatedAt;
	return chats
		.filter((chat) => chat.folderPath && keys.has(folderKey(chat.folderPath)))
		.sort((a, b) => stamp(b) - stamp(a));
}
