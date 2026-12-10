import { describe, expect, mock, test } from "bun:test";
import {
	canDownloadSharedFile,
	downloadSharedFile,
	sharedFileOpenAction,
	sharedFileThumbnailUrl,
	showSharedFileInChat,
} from "./shared-file-actions.ts";
import type { SharedFile } from "./shared-files.ts";

function file(overrides: Partial<SharedFile> = {}): SharedFile {
	return {
		conversationId: "c1",
		conversationTitle: "Launch plan",
		id: "c1:m1:0",
		messageId: "m1",
		name: "brief.pdf",
		origin: "attachment",
		postedBy: { kind: "user" },
		...overrides,
	};
}

const PNG = "data:image/png;base64,AAAA";

describe("sharedFileThumbnailUrl", () => {
	test("draws raster images the transcript would draw", () => {
		expect(
			sharedFileThumbnailUrl(file({ mediaType: "image/png", url: PNG }))
		).toBe(PNG);
		expect(
			sharedFileThumbnailUrl(
				file({ mediaType: "image/png", url: "https://cdn.test/a.png" })
			)
		).toBe("https://cdn.test/a.png");
	});

	test("never draws an SVG data address or a non-image", () => {
		expect(
			sharedFileThumbnailUrl(
				file({
					mediaType: "image/svg+xml",
					url: "data:image/svg+xml;base64,PHN2Zz4=",
				})
			)
		).toBeNull();
		expect(
			sharedFileThumbnailUrl(file({ url: "data:application/pdf;base64,AA" }))
		).toBeNull();
		expect(sharedFileThumbnailUrl(file({ mediaType: "image/png" }))).toBeNull();
	});
});

describe("canDownloadSharedFile", () => {
	test("data, blob and stored files only", () => {
		expect(canDownloadSharedFile(file({ url: "data:text/plain,hi" }))).toBe(
			true
		);
		expect(canDownloadSharedFile(file({ url: "blob:http://x/1" }))).toBe(true);
		expect(canDownloadSharedFile(file({ docId: "d", spaceId: "s" }))).toBe(
			true
		);
		expect(canDownloadSharedFile(file({ url: "https://cdn.test/a.pdf" }))).toBe(
			false
		);
		expect(canDownloadSharedFile(file({ spaceId: "s" }))).toBe(false);
		expect(canDownloadSharedFile(file())).toBe(false);
	});
});

describe("sharedFileOpenAction", () => {
	test("picks the first action that works", () => {
		expect(
			sharedFileOpenAction(file({ mediaType: "image/png", url: PNG }))
		).toBe("lightbox");
		const artifact = {
			content: "<p>x</p>",
			id: "artifact-1",
			kind: "html" as const,
			sourceMessageId: "m1",
			title: "Page",
		};
		expect(sharedFileOpenAction(file({ artifact, origin: "artifact" }))).toBe(
			"artifact"
		);
		expect(
			sharedFileOpenAction(
				file({
					artifact: { ...artifact, content: "", url: "/api/x" },
					docId: "d",
					origin: "artifact",
					spaceId: "s",
				})
			)
		).toBe("stored-file");
		expect(sharedFileOpenAction(file({ docId: "d", spaceId: "s" }))).toBe(
			"stored-file"
		);
		// A created artifact with only a web address is opened from the chat.
		expect(
			sharedFileOpenAction(
				file({
					artifact: { ...artifact, content: "", url: "https://x.test/a" },
					origin: "artifact",
				})
			)
		).toBe("show-in-chat");
		expect(sharedFileOpenAction(file({ url: "data:text/plain,hi" }))).toBe(
			"download"
		);
		expect(sharedFileOpenAction(file({ url: "https://cdn.test/a.pdf" }))).toBe(
			"show-in-chat"
		);
	});
});

describe("downloadSharedFile", () => {
	test("a stored file goes through the node's blob route", async () => {
		const blob = new Blob(["x"]);
		const fetchStored = mock((_spaceId: string, _docId: string) =>
			Promise.resolve(blob)
		);
		const blobFromUrl = mock((_url: string) => Promise.resolve(null));
		const save = mock((_blob: Blob, _name: string) => "brief.pdf");
		const saved = await downloadSharedFile(
			file({ docId: "d1", spaceId: "s1", url: "data:text/plain,hi" }),
			{ blobFromUrl, fetchStored, save }
		);
		expect(saved).toBe(true);
		expect(fetchStored).toHaveBeenCalledWith("s1", "d1");
		expect(blobFromUrl).not.toHaveBeenCalled();
		expect(save).toHaveBeenCalledWith(blob, "brief.pdf");
	});

	test("an inline address is decoded in place", async () => {
		const blob = new Blob(["hi"]);
		const save = mock((_blob: Blob, _name: string) => "a");
		const saved = await downloadSharedFile(
			file({ url: "data:text/plain,hi" }),
			{
				blobFromUrl: () => Promise.resolve(blob),
				fetchStored: () => Promise.reject(new Error("unused")),
				save,
			}
		);
		expect(saved).toBe(true);
		expect(save).toHaveBeenCalledTimes(1);
	});

	test("refuses a web address and saves nothing on a failure", async () => {
		const save = mock((_blob: Blob, _name: string) => "a");
		const deps = {
			blobFromUrl: mock((_url: string) => Promise.resolve(null)),
			fetchStored: () => Promise.reject(new Error("403")),
			save,
		};
		expect(
			await downloadSharedFile(file({ url: "https://cdn.test/a.pdf" }), deps)
		).toBe(false);
		expect(deps.blobFromUrl).not.toHaveBeenCalled();
		expect(
			await downloadSharedFile(file({ docId: "d", spaceId: "s" }), deps)
		).toBe(false);
		expect(await downloadSharedFile(file({ url: "blob:x" }), deps)).toBe(false);
		expect(save).not.toHaveBeenCalled();
	});
});

describe("showSharedFileInChat", () => {
	function deps(action: string | undefined | Error) {
		const calls: string[] = [];
		return {
			calls,
			value: {
				openChat: (id: string, title?: string) =>
					calls.push(`open ${id} ${title}`),
				requestScrollToMessage: (id: string, messageId: string) =>
					calls.push(`queue ${id} ${messageId}`),
				routeOpen: (id: string, messageId: string) => {
					calls.push(`route ${id} ${messageId}`);
					return action instanceof Error
						? Promise.reject(action)
						: Promise.resolve(action);
				},
				scrollOnScreen: (messageId: string) =>
					calls.push(`scroll ${messageId}`),
			},
		};
	}

	test("opens the chat here and scrolls to the message", async () => {
		const { calls, value } = deps("createCurrent");
		await showSharedFileInChat(file(), value);
		expect(calls).toEqual([
			"route c1 m1",
			"open c1 Launch plan",
			"queue c1 m1",
			"scroll m1",
		]);
	});

	test("leaves it to the window that already shows the chat", async () => {
		const { calls, value } = deps("focused");
		await showSharedFileInChat(file(), value);
		expect(calls).toEqual(["route c1 m1"]);
	});

	test("a routing failure still opens the chat here", async () => {
		const { calls, value } = deps(new Error("no native"));
		await showSharedFileInChat(file(), value);
		expect(calls).toContain("open c1 Launch plan");
	});
});
