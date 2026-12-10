// Saving or resolving a comment used to end in `.catch(() => undefined)`, so a
// host that failed to store the discussion left the person believing it was
// saved. Each failure now raises an error toast.

import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

const ownsDom = typeof document === "undefined";
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
Reflect.set(Element.prototype, "getAnimations", () => []);

const { createRoot } = await import("react-dom/client");
const { createPlateEditor, Plate } = await import("platejs/react");
const { CommentKit } = await import("../plugins/comment-kit.tsx");
const { DiscussionKit, discussionPlugin } = await import(
	"../plugins/discussion-kit.tsx"
);
const { Comment } = await import("./comment.tsx");
const { Toaster } = await import("../../sileo.tsx");
const { sileo } = await import("sileo");

const USER = "local-user";
const comment = {
	contentRich: [{ type: "p", children: [{ text: "Looks good" }] }],
	createdAt: new Date("2026-03-09T10:00:00.000Z"),
	discussionId: "discussion-1",
	id: "comment-1",
	isEdited: false,
	userId: USER,
};

function failingEditor() {
	const editor = createPlateEditor({
		plugins: [...CommentKit, ...DiscussionKit],
		value: [{ type: "p", children: [{ text: "Document" }] }],
	});
	editor.setOption(discussionPlugin, "currentUserId", USER);
	editor.setOption(discussionPlugin, "discussions", [
		{
			comments: [comment],
			createdAt: comment.createdAt,
			id: comment.discussionId,
			isResolved: false,
			userId: USER,
		},
	]);
	editor.setOption(discussionPlugin, "onDiscussionsChange", () => {
		throw new Error("shared document is read-only");
	});
	return editor;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => {
		sileo.clear();
		root.unmount();
		await Promise.resolve();
	});
	container.remove();
	document.body.replaceChildren();
});

afterAll(async () => {
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

async function render(editingId: string | null) {
	const editor = failingEditor();
	await act(async () => {
		root.render(
			<>
				<Plate editor={editor}>
					<Comment
						comment={comment}
						discussionLength={1}
						editingId={editingId}
						index={0}
						setEditingId={() => undefined}
					/>
				</Plate>
				<Toaster />
			</>
		);
		await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
	});
}

async function waitForText(text: string) {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		if (document.body.textContent?.includes(text)) {
			return;
		}
		await act(async () => {
			await new Promise<void>((resolve) => window.setTimeout(resolve, 5));
		});
	}
	throw new Error(`Missing toast: ${text}`);
}

async function click(element: Element | null | undefined) {
	if (!element) {
		throw new Error("Missing button");
	}
	await act(async () => {
		(element as HTMLElement).click();
		await Promise.resolve();
	});
}

test("a failed comment save shows an error toast", async () => {
	await render(comment.id);

	await click(container.querySelector('button[aria-label="Save"]'));

	await waitForText("Couldn't save this comment.");
});

test("a failed resolve shows an error toast", async () => {
	await render(null);
	const thread = container.firstElementChild;
	await act(async () => {
		thread?.dispatchEvent(
			new MouseEvent("mouseover", { bubbles: true, relatedTarget: null })
		);
		await Promise.resolve();
	});

	// The hover actions show the resolve button first, ahead of the more menu.
	await click(
		container.querySelector(".absolute.end-0.top-0 button:first-of-type")
	);

	await waitForText("Couldn't resolve this comment.");
});
