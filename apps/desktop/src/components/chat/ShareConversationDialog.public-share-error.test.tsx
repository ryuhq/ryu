import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

// When the public-link lookup fails the dialog must say so. Showing the chat
// as unpublished would hide a live link, and Done would then revoke it unseen.

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

mock.module("@/lib/auth-client.ts", () => ({
	getActiveUserId: () => "owner-1",
	listAccounts: () => [
		{ email: "owner@fixture.test", name: "Owner", userId: "owner-1" },
	],
}));
mock.module("@/src/lib/api/conversation-sharing.ts", () => ({
	getConversationAccess: async () => ({
		can_manage: true,
		collaborators: [],
		owner_user_id: "owner-1",
		team_id: null,
		visibility: "private",
	}),
	getPrincipalDirectory: async () => ({ members: [], teams: [] }),
	getPublicShare: () => Promise.reject(new Error("Control plane unreachable")),
	publishPublicShare: async () => {
		throw new Error("not expected");
	},
	revokePublicShare: async () => undefined,
	setConversationAccess: async () => ({ ok: true }),
}));
mock.module("@/src/lib/api/conversation-history.ts", () => ({
	getHistoryPreview: () => new Promise(() => undefined),
	saveGitHistory: async () => undefined,
	syncGitHistory: async () => undefined,
}));
mock.module("./ShareConversationDialog-people-section.tsx", () => ({
	ShareConversationPeopleSection: () => null,
}));
mock.module("./ShareConversationDialog-general-section.tsx", () => ({
	ShareConversationGeneralSection: () => null,
}));
mock.module("./ShareConversationDialog-history-section.tsx", () => ({
	ShareConversationHistorySection: () => null,
}));

const { createRoot } = await import("react-dom/client");
const { ShareConversationDialog } = await import(
	"./ShareConversationDialog.tsx"
);

let root: Root | null = null;

afterEach(async () => {
	await act(async () => root?.unmount());
	root = null;
	document.body.replaceChildren();
});

test("a failed public-link lookup is shown instead of reading as unpublished", async () => {
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<ShareConversationDialog
				conversationId="conversation-1"
				onOpenChange={() => undefined}
				open
				target={{ token: null, url: "http://node.fixture.test" }}
				title="Fixture chat"
			/>
		)
	);
	for (
		let attempt = 0;
		attempt < 50 && !document.body.querySelector('[role="alert"]');
		attempt++
	) {
		await act(async () => {
			await new Promise<void>((resolve) => setTimeout(resolve, 0));
		});
	}
	expect(document.body.querySelector('[role="alert"]')?.textContent).toBe(
		"Couldn't check whether this chat has a public link: Control plane unreachable"
	);
});
