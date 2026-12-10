// An announcement's link hands off to the browser. When the desktop shell
// cannot open it, the person sees a toast instead of a button that does
// nothing. The feed hooks return one unread announcement (which the tray opens
// on its own); the detail dialog's artwork is replaced by its link button.
import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ContextType } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Announcement } from "@/src/lib/api/announcements.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

mock.module("@/src/contexts/entitlement-context.tsx", () => ({
	useEntitlementContext: () => ({
		requestUpgrade: () => undefined,
		verdict: null,
	}),
}));
mock.module("@/src/lib/window-routing.ts", () => ({
	listenForEntityActivation: async () => () => undefined,
	registerWindowTabs: async () => undefined,
	tabEntityKey: () => null,
}));

const noop = async () => undefined;
const ANNOUNCEMENT: Announcement = {
	blobColors: [],
	body: "What changed this week.",
	color: null,
	createdAt: null,
	icon: null,
	iconUrl: null,
	id: "release-notes",
	linkLabel: "Read the notes",
	linkUrl: "https://ryu.example.test/changelog",
	read: false,
	title: "Release notes",
	type: "card",
	visualCode: null,
	visualIcon: null,
	visualIconBackground: null,
	visualIconDither: null,
	visualIconUrl: null,
};
const APPROVALS = {
	approvals: [],
	approve: noop,
	deciding: null,
	error: null,
	loading: false,
	reject: noop,
};
const QUESTS = {
	acceptSuggestion: noop,
	dismissSuggestion: noop,
	loading: false,
	quests: [],
};
const NOTIFICATIONS = {
	ack: async () => true,
	acking: null,
	archive: noop,
	error: null,
	loading: false,
	markRead: noop,
	meId: null,
	notifications: [],
	unarchive: noop,
};
const ANNOUNCEMENTS = {
	announcements: [ANNOUNCEMENT],
	authed: true,
	dismiss: noop,
	loading: false,
	markRead: noop,
	refresh: noop,
	unreadCount: 1,
};
const NO_SYSTEM_ANNOUNCEMENTS: never[] = [];
mock.module("@/src/hooks/useApprovals.ts", () => ({
	useApprovals: () => APPROVALS,
}));
mock.module("@/src/hooks/useQuests.ts", () => ({ useQuests: () => QUESTS }));
mock.module("@/src/hooks/useNotifications.ts", () => ({
	useNotifications: () => NOTIFICATIONS,
}));
mock.module("@/src/hooks/useAnnouncements.ts", () => ({
	useAnnouncements: () => ANNOUNCEMENTS,
}));
mock.module("@/src/hooks/useSystemAnnouncements.ts", () => ({
	useSystemAnnouncements: () => NO_SYSTEM_ANNOUNCEMENTS,
}));
mock.module(
	"@/src/components/notifications/LazyAnnouncementDetailDialog.tsx",
	() => ({
		AnnouncementDetailDialog: ({
			announcement,
			onOpenLink,
			open,
		}: {
			announcement: Announcement | null;
			onOpenLink: (announcement: Announcement) => void;
			open: boolean;
		}) =>
			open && announcement ? (
				<button onClick={() => onOpenLink(announcement)} type="button">
					Open announcement link
				</button>
			) : null,
	})
);

const { TabsContext } = await import("@/src/contexts/TabsContext.tsx");
const { InboxCenter } = await import("./InboxCenter.tsx");
const { DesktopWorkbenchProvider } = await import(
	"@/src/workbench/DesktopWorkbenchContext.tsx"
);
const { installedAppsQuery } = await import("@/src/hooks/useAppsCatalog.ts");
const { useNodeStore } = await import("@/src/store/useNodeStore.ts");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");

let root: Root | undefined;
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	sileo.clear();
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});

async function until(check: () => boolean) {
	for (let i = 0; i < 250; i++) {
		if (check()) {
			return;
		}
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 8));
		});
	}
	throw new Error("Timed out waiting for the condition");
}

test("an announcement link the shell cannot open is reported in a toast", async () => {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Number.MAX_VALUE } },
	});
	const node = useNodeStore.getState().getActiveNode();
	client.setQueryData(
		installedAppsQuery({
			url: node.url,
			token: node.token,
			userJwt: node.userJwt ?? null,
		}).queryKey,
		[]
	);
	const tabs = {
		openTab: () => undefined,
	} as unknown as NonNullable<ContextType<typeof TabsContext>>;
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () =>
		root?.render(
			<QueryClientProvider client={client}>
				<DesktopWorkbenchProvider
					persistenceDelayMs={60_000}
					storage={localStorage}
				>
					<TabsContext.Provider value={tabs}>
						<Toaster />
						<InboxCenter layout="split" showAnnouncements />
					</TabsContext.Provider>
				</DesktopWorkbenchProvider>
			</QueryClientProvider>
		)
	);
	const link = () =>
		[...document.querySelectorAll("button")].find(
			(button) => button.textContent?.trim() === "Open announcement link"
		);
	await until(() => link() !== undefined);
	// The shell is present but refuses the hand-off.
	Reflect.set(window, "__TAURI_INTERNALS__", {
		invoke: () => Promise.reject(new Error("No default browser")),
		transformCallback: () => 0,
	});
	await act(async () => link()?.click());
	await until(() =>
		(document.body.textContent ?? "").includes("Couldn't open the link")
	);
	expect(document.body.textContent).toContain("No default browser");
	client.clear();
});
