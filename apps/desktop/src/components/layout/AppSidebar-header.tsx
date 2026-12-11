import {
	CalendarClockIcon,
	CpuIcon,
	LibraryIcon,
	PackageIcon,
	PackageOpenIcon,
	PencilEdit02Icon,
	Search01Icon,
	Share01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useI18n } from "@ryu/i18n/react";
import {
	SidebarHeader,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
} from "@ryu/ui/components/sidebar.tsx";
import type { ReactNode } from "react";
import { NodeSelector } from "@/src/components/shell/NodeSelector.tsx";
import type { useChatHistoryContext } from "@/src/contexts/ChatHistoryContext.tsx";
import type { useConsoleAccess } from "@/src/hooks/useConsoleAccess.ts";
import type { usePluginContributions } from "@/src/hooks/usePluginContributions.ts";
import { isRyuBot } from "@/src/lib/product.ts";
import { BotProfileCard } from "../bot/BotProfileCard.tsx";
import { TabbedSectionNav } from "./AppSidebar-tabbed-nav.tsx";
import { SidebarBrandBadge } from "./SidebarBrandBadge.tsx";
import {
	ChromeButtonShell,
	type ChromeDnd,
	ChromeHideMenu,
	type ChromeMenu,
	DynamicSidebarButton,
	NavTabButton,
} from "./sidebar-chrome-buttons.tsx";
import type { SidebarModeDescriptor } from "./sidebar-modes.ts";
import { type ChromeKey, isDynamicChromeKey } from "./sidebar-panel-state.tsx";
import type { SectionKey } from "./sidebar-sections.ts";

type ContributedButtons = ReturnType<
	typeof usePluginContributions
>["sidebar_buttons"];

interface HeaderButtonContext {
	chromeMenu: ChromeMenu;
	/** Icon-only buttons for the compact secondary row. */
	compact?: boolean;
	contributedButtons: ContributedButtons;
	handleNewConversation: () => void;
	t: ReturnType<typeof useI18n>["t"];
}

/** The top rows (New chat, Search): the same 32px height, 8px inset and
 *  radius as a chat row, so their text starts on the list's left edge. */
const PRIMARY_ROW_CLASS =
	"h-8 cursor-default gap-2 rounded-lg px-2 font-medium text-sidebar-foreground [&_svg]:text-muted-foreground";

/** The chrome that stays at the top of the sidebar as full rows. Everything
 *  else (Library, Compute, Share, Customize and app buttons) moves to the
 *  compact icon row above the account footer. */
export const PRIMARY_CHROME: ReadonlySet<ChromeKey> = new Set(["new-chat"]);

/** Opens the command palette, the same search the titlebar button opens. */
function openSearch() {
	window.dispatchEvent(new CustomEvent("ryu:open-command-palette"));
}

// One reorderable header button, by key. Returns the button's inner content;
// ChromeButtonShell (below) supplies the draggable SidebarMenuItem wrapper.
export function renderSidebarHeaderButton(
	key: ChromeKey,
	{
		chromeMenu,
		compact = false,
		contributedButtons,
		handleNewConversation,
		t,
	}: HeaderButtonContext
): ReactNode {
	switch (key) {
		case "new-chat":
			return (
				<ChromeHideMenu chromeKey="new-chat" label="New chat" menu={chromeMenu}>
					<SidebarMenuButton
						className={PRIMARY_ROW_CLASS}
						onClick={handleNewConversation}
						size="compact"
					>
						<HugeiconsIcon className="size-4" icon={PencilEdit02Icon} />
						<span>{t("sidebar.chrome.new-chat", {}, "New chat")}</span>
					</SidebarMenuButton>
				</ChromeHideMenu>
			);
		// "search" now renders as an icon next to the node selector (see the
		// SidebarHeader row below), not as a header button.
		// "home" is represented by the owning app's Apps-shelf tile; no hardcoded
		// case. The key stays in BuiltinChromeKey/CHROME_LABELS for graceful
		// filtering of any stale persisted layout.
		case "library":
			return (
				<NavTabButton
					chromeKey="library"
					compact={compact}
					icon={LibraryIcon}
					label={t("sidebar.chrome.library", {}, "Library")}
					menu={chromeMenu}
					path="/library"
				/>
			);
		case "routines":
			return (
				<NavTabButton
					chromeKey="routines"
					icon={CalendarClockIcon}
					label="Routines"
					menu={chromeMenu}
					path="/routines"
				/>
			);
		case "compute":
			return (
				<NavTabButton
					chromeKey="compute"
					compact={compact}
					icon={CpuIcon}
					label="Compute"
					menu={chromeMenu}
					path="/compute"
				/>
			);
		case "share":
			return (
				<NavTabButton
					chromeKey="share"
					compact={compact}
					icon={Share01Icon}
					label="Share"
					menu={chromeMenu}
					path="/share"
				/>
			);
		// "memory" is represented by the owning app's Apps-shelf tile. The key stays
		// in BuiltinChromeKey/CHROME_LABELS so a stale persisted layout is filtered
		// out gracefully rather than crashing.
		case "store":
			return (
				<NavTabButton
					activeIcon={PackageOpenIcon}
					chromeKey="store"
					compact={compact}
					icon={PackageIcon}
					label={t("sidebar.chrome.customize", {}, "Customize")}
					menu={chromeMenu}
					path="/store"
				/>
			);
		// "marketplace"/"apps"/"extensions" deliberately have NO case here, for the
		// reason given above CHROME_ORDER: all three folded into the Customize
		// (Store) shell as sections and no longer get their own sidebar button.
		// They kept unreachable cases for a while, which was worse than nothing —
		// `CHROME_ORDER` excludes the keys, so the cases could never run, and the
		// dead "marketplace" branch still rendered a storefront glyph while the
		// live Store button renders `PackageIcon`. A glyph that only exists on a
		// nothing reaches is a glyph nobody keeps in sync. The keys themselves stay
		// in BuiltinChromeKey/CHROME_LABELS so a stale persisted layout is filtered
		// gracefully; `default` returns null for them.
		// Tasks/Timeline/Activity/Calendar have no case here either: they are
		// Ryu Apps, listed by `AppsSection` from the enabled-companion feed. See
		// the note above CHROME_ORDER.
		default: {
			// Plugin-registered header button (`plugin:<pluginId>:<buttonId>`): resolve
			// the contribution from the feed and render it generically.
			if (isDynamicChromeKey(key)) {
				const button = contributedButtons.find(
					(b) => `plugin:${b.plugin}:${b.id}` === key
				);
				return button ? (
					<DynamicSidebarButton
						button={button}
						compact={compact}
						menu={chromeMenu}
					/>
				) : null;
			}
			return null;
		}
	}
}

/** The panel header: node selector or bot badge, brand, the reorderable
 *  header buttons, and (in strip modes) the tabbed section selector. */
export function SidebarPanelHeader({
	activeMode,
	activeTabbedKey,
	botProduct,
	canSwitchToConsole,
	chromeDnd,
	chromeMenu,
	contributedButtons,
	conversations,
	handleNewConversation,
	hiddenChrome,
	renderChromeOrder,
	sectionLabels,
	setActiveTabbedSection,
	tabbedKeys,
}: {
	activeMode: SidebarModeDescriptor;
	activeTabbedKey: SectionKey | null;
	botProduct: boolean;
	canSwitchToConsole: ReturnType<typeof useConsoleAccess>["canSwitchToConsole"];
	chromeDnd: ChromeDnd;
	chromeMenu: ChromeMenu;
	contributedButtons: ContributedButtons;
	conversations: ReturnType<typeof useChatHistoryContext>["conversations"];
	handleNewConversation: () => void;
	hiddenChrome: Set<string>;
	renderChromeOrder: ChromeKey[];
	sectionLabels: Record<string, string>;
	setActiveTabbedSection: (key: SectionKey) => void;
	tabbedKeys: SectionKey[];
}) {
	const { t } = useI18n();
	const renderHeaderButton = (key: ChromeKey) =>
		renderSidebarHeaderButton(key, {
			chromeMenu,
			contributedButtons,
			handleNewConversation,
			t,
		});
	const primaryOrder = renderChromeOrder.filter((key) =>
		PRIMARY_CHROME.has(key)
	);
	const showSearch = !(botProduct || hiddenChrome.has("search"));
	return (
		<SidebarHeader spacing="flush">
			{botProduct ? (
				// The titlebar line belongs to the window's nav cluster, which sits
				// over the sidebar's top-left corner; the connection status moved to
				// the bottom of the panel (see AppSidebar), so this is a drag strip.
				<div aria-hidden className="h-10 shrink-0" data-tauri-drag-region />
			) : (
				!hiddenChrome.has("node-selector") && (
					<div
						// pt-2 drops this row onto the top row's shared centerline (see
						// Layout): sidebar top pad 2 + pt-2 + h-8 centers the selector at
						// 30.72px — the tab strip's natural line (SidebarInset m-2 +
						// h-12/2), matched by the nav cluster and macOS traffic lights.
						className="flex items-center gap-2 px-2 pt-2 pb-1"
						data-tauri-drag-region
					>
						{/* Back/forward/sidebar-toggle/search live pinned at the window's
							    top-left (in Layout). The node selector is right-aligned here so
							    it never collides with that cluster. */}
						<div
							className="ms-auto flex items-center gap-0.5"
							data-tauri-drag-region={false}
						>
							<NodeSelector mode="compact-dropdown" />
						</div>
					</div>
				)
			)}
			{/* New chat and Search first, as full rows on the list's left edge:
			    the two things a chat list is for. */}
			<div
				// The header's own p-2 is the list's 8px inset, so the rows here
				// start on the same edge as every chat row and section label.
				className={hiddenChrome.has("node-selector") ? "pt-2" : undefined}
				data-testid="sidebar-header-actions"
			>
				<SidebarMenu>
					{primaryOrder.map((key) => (
						<ChromeButtonShell chromeKey={key} dnd={chromeDnd} key={key}>
							{renderHeaderButton(key)}
						</ChromeButtonShell>
					))}
					{showSearch ? (
						<SidebarMenuItem>
							<SidebarMenuButton
								className={PRIMARY_ROW_CLASS}
								onClick={openSearch}
								size="compact"
							>
								<HugeiconsIcon className="size-4" icon={Search01Icon} />
								<span>{t("sidebar.chrome.search", {}, "Search")}</span>
							</SidebarMenuButton>
						</SidebarMenuItem>
					) : null}
				</SidebarMenu>
			</div>
			{botProduct ? <BotProfileCard conversations={conversations} /> : null}
			{!hiddenChrome.has("logo") && (
				<SidebarBrandBadge
					canSwitchToConsole={canSwitchToConsole}
					canSwitchToOs={!isRyuBot()}
					// Same 32px row, 8px inset and 2px step as New chat and Search above
					// it (the header's gap-2 would otherwise leave an 8px hole).
					className="-mt-1.5"
				/>
			)}
			{/* Every mode but the stacked one puts the section selectors below the
				    header button stack as a horizontal tab strip (not menu rows); the
				    chosen section's list shows in the scrollable content below. Which
				    sections are on the strip is the mode's business — see
				    `layout/sidebar-modes.ts`. */}
			{activeMode.layout === "strip" && (
				<TabbedSectionNav
					activeKey={activeTabbedKey}
					keys={tabbedKeys}
					labels={sectionLabels}
					onSelect={setActiveTabbedSection}
				/>
			)}
		</SidebarHeader>
	);
}

/**
 * The secondary destinations (Library, Compute, Share, Customize and any
 * app-registered buttons) as one compact row of icon buttons above the account
 * footer, so the top of the sidebar stays New chat, Search and the list. Each
 * keeps its tooltip, middle-click, and right-click menu (open in a new tab or
 * window, move, hide); the order still follows the Customize dialog.
 */
export function SidebarSecondaryNav({
	chromeMenu,
	contributedButtons,
	handleNewConversation,
	renderChromeOrder,
}: {
	chromeMenu: ChromeMenu;
	contributedButtons: ContributedButtons;
	handleNewConversation: () => void;
	renderChromeOrder: ChromeKey[];
}) {
	const { t } = useI18n();
	const keys = renderChromeOrder.filter((key) => !PRIMARY_CHROME.has(key));
	if (keys.length === 0) {
		return null;
	}
	return (
		<nav
			aria-label={t("sidebar.chrome.more", {}, "More")}
			className="flex flex-wrap items-center gap-0.5 px-2 pt-1"
			data-testid="sidebar-secondary-nav"
		>
			{keys.map((key) => (
				<span className="contents" key={key}>
					{renderSidebarHeaderButton(key, {
						chromeMenu,
						compact: true,
						contributedButtons,
						handleNewConversation,
						t,
					})}
				</span>
			))}
		</nav>
	);
}
