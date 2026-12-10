import { describe, expect, test } from "bun:test";
import {
	isListableFileUrl,
	matchesSharedFileFilter,
	matchesSharedFileQuery,
	mergeSharedFiles,
	projectChats,
	type SharedFile,
	sharedFileCategory,
	sharedFileId,
	sortSharedFilesNewestFirst,
	visibleSharedFiles,
} from "./shared-files.ts";

function file(overrides: Partial<SharedFile> & { id: string }): SharedFile {
	return {
		conversationId: "c1",
		messageId: "m1",
		name: "file.bin",
		origin: "attachment",
		postedBy: { kind: "user" },
		...overrides,
	};
}

describe("projectChats", () => {
	const chats = [
		{ folderPath: "/w/app", id: "a", updatedAt: 1 },
		{ folderPath: "/w/app/", id: "b", lastMessageAt: 9, updatedAt: 2 },
		{ archived: true, folderPath: "/w/docs", id: "c", updatedAt: 5 },
		{ folderPath: "/w/other", id: "d", updatedAt: 7 },
		{ id: "e", updatedAt: 8 },
	];

	test("a folder lists its own chats, newest first, spelling ignored", () => {
		expect(projectChats(chats, "/w/app").map((chat) => chat.id)).toEqual([
			"b",
			"a",
		]);
	});

	test("a workspace project lists the chats of every folder it holds", () => {
		const projects = [{ folders: ["/w/app", "/w/docs"] }];
		expect(
			projectChats(chats, "/w/docs/", projects).map((chat) => chat.id)
		).toEqual(["b", "c", "a"]);
	});

	test("an unknown folder lists nothing", () => {
		expect(projectChats(chats, "/nowhere")).toEqual([]);
	});
});

describe("sharedFileId", () => {
	test("joins chat, message and part like Core does", () => {
		expect(sharedFileId("c1", "m7", 2)).toBe("c1:m7:2");
		expect(sharedFileId("c1", "m7", "attachment-0")).toBe("c1:m7:attachment-0");
	});
});

describe("isListableFileUrl", () => {
	test("keeps data, blob and https addresses only", () => {
		expect(isListableFileUrl("data:text/plain,hi")).toBe(true);
		expect(isListableFileUrl("blob:http://x/1")).toBe(true);
		expect(isListableFileUrl("https://cdn.test/a.png")).toBe(true);
		expect(isListableFileUrl("http://cdn.test/a.png")).toBe(false);
		expect(isListableFileUrl("file:///etc/passwd")).toBe(false);
		expect(isListableFileUrl("/Users/me/secret.pdf")).toBe(false);
		expect(isListableFileUrl("C:\\Users\\me\\a.pdf")).toBe(false);
		expect(isListableFileUrl("javascript:alert(1)")).toBe(false);
	});
});

describe("sharedFileCategory", () => {
	test("images by type or by name", () => {
		expect(
			sharedFileCategory({
				mediaType: "image/png",
				name: "",
				origin: "attachment",
			})
		).toBe("image");
		expect(
			sharedFileCategory({ name: "photo.JPG", origin: "attachment" })
		).toBe("image");
		expect(
			sharedFileCategory({
				mediaType: "image/*",
				name: "",
				origin: "generated",
			})
		).toBe("image");
	});

	test("documents by type, by name and text files", () => {
		expect(
			sharedFileCategory({
				mediaType: "application/pdf",
				name: "x",
				origin: "attachment",
			})
		).toBe("document");
		expect(
			sharedFileCategory({ name: "plan.docx", origin: "attachment" })
		).toBe("document");
		expect(
			sharedFileCategory({
				mediaType: "text/markdown",
				name: "notes",
				origin: "attachment",
			})
		).toBe("document");
	});

	test("an artifact without a type is a document, anything else is other", () => {
		expect(sharedFileCategory({ name: "Diagram", origin: "artifact" })).toBe(
			"document"
		);
		expect(
			sharedFileCategory({ name: "backup.zip", origin: "attachment" })
		).toBe("other");
		expect(
			sharedFileCategory({
				mediaType: "application/zip",
				name: "x",
				origin: "artifact",
			})
		).toBe("other");
	});
});

describe("filters and search", () => {
	const image = file({ id: "1", mediaType: "image/png", name: "shot.png" });
	const pdf = file({
		id: "2",
		mediaType: "application/pdf",
		name: "brief.pdf",
	});
	const zip = file({ id: "3", name: "build.zip" });

	test("each kind filter keeps its own group", () => {
		expect(matchesSharedFileFilter(image, "all")).toBe(true);
		expect(matchesSharedFileFilter(image, "images")).toBe(true);
		expect(matchesSharedFileFilter(pdf, "images")).toBe(false);
		expect(matchesSharedFileFilter(pdf, "documents")).toBe(true);
		expect(matchesSharedFileFilter(zip, "other")).toBe(true);
		expect(matchesSharedFileFilter(zip, "documents")).toBe(false);
	});

	test("search reads name, poster and chat title, ignoring case", () => {
		const posted = file({
			conversationTitle: "Launch Plan",
			id: "4",
			name: "a.txt",
			postedBy: { kind: "agent", name: "Researcher" },
		});
		expect(matchesSharedFileQuery(posted, "  ")).toBe(true);
		expect(matchesSharedFileQuery(posted, "A.TXT")).toBe(true);
		expect(matchesSharedFileQuery(posted, "search")).toBe(true);
		expect(matchesSharedFileQuery(posted, "launch")).toBe(true);
		expect(matchesSharedFileQuery(posted, "budget")).toBe(false);
	});

	test("visibleSharedFiles filters, searches and sorts", () => {
		const files = [
			file({ createdAt: 1, id: "a", name: "old.png", mediaType: "image/png" }),
			file({ createdAt: 3, id: "b", name: "new.png", mediaType: "image/png" }),
			pdf,
		];
		expect(visibleSharedFiles(files, "images", "").map((f) => f.id)).toEqual([
			"b",
			"a",
		]);
		expect(visibleSharedFiles(files, "all", "old").map((f) => f.id)).toEqual([
			"a",
		]);
	});
});

describe("sortSharedFilesNewestFirst", () => {
	test("newest first, undated last in their own order, stable ties", () => {
		const sorted = sortSharedFilesNewestFirst([
			file({ id: "u1" }),
			file({ createdAt: 5, id: "t1" }),
			file({ createdAt: 9, id: "n" }),
			file({ id: "u2" }),
			file({ createdAt: 5, id: "t2" }),
		]);
		expect(sorted.map((f) => f.id)).toEqual(["n", "t1", "t2", "u1", "u2"]);
	});
});

describe("mergeSharedFiles", () => {
	test("the first copy of an id wins", () => {
		const merged = mergeSharedFiles(
			[file({ id: "x", name: "from node" })],
			[file({ id: "x", name: "from screen" }), file({ id: "y" })]
		);
		expect(merged.map((f) => [f.id, f.name])).toEqual([
			["x", "from node"],
			["y", "file.bin"],
		]);
	});
});
