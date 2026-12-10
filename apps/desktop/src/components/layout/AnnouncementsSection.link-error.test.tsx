// An announcement's link hands off to the browser. When the desktop shell
// cannot open it, the person sees a toast instead of a button that does
// nothing. The feed hook returns one unread announcement (which the section
// opens on its own); the detail dialog's artwork is replaced by its link
// button.
import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ContextType } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Announcement } from "@/src/lib/api/announcements.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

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
const { AnnouncementsSection } = await import("./AnnouncementsSection.tsx");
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
	const tabs = {
		openTab: () => undefined,
	} as unknown as NonNullable<ContextType<typeof TabsContext>>;
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () =>
		root?.render(
			<TabsContext.Provider value={tabs}>
				<Toaster />
				<AnnouncementsSection />
			</TabsContext.Provider>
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
});
