// Design-review proof page: the desktop app's main screens, composed from the
// real components so the same page can be captured from two checkouts (before
// and after a UI change) and compared side by side.
//
//   ?screen=signin    the real LoginView in the window frame (PageWrapper)
//   ?screen=newchat   window: title-bar row, real AppSidebar, empty chat stage
//   ?screen=chat      same window with a short conversation and the composer
//   ?screen=settings  the new-chat window with the real SettingsDialog open
//   &theme=light|dark
//
// The title-bar row is a stand-in with the production geometry (h-14, pt-2,
// px-2, windowChromeLayout margins); the real TitleBar needs the whole
// tab/workbench shell. Files that only exist in newer checkouts (the window
// caption buttons) are loaded optionally through import.meta.glob, so an older
// checkout renders the page without them. Example content only; the capture
// script (app-screens-proof.capture.ts) serves the Core API.

import { Add01Icon, CpuIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { LoginView } from "@ryu/blocks/desktop/login.tsx";
import { I18nProvider } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { SidebarInset, SidebarProvider } from "@ryu/ui/components/sidebar.tsx";
import { TooltipProvider } from "@ryu/ui/components/tooltip.tsx";
import { cn } from "@ryu/ui/lib/utils.ts";
import { QueryClientProvider } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { ThemeProvider } from "next-themes";
import {
	type ComponentType,
	type CSSProperties,
	lazy,
	type ReactNode,
	Suspense,
	useEffect,
} from "react";
import { createRoot } from "react-dom/client";
import { AgentChat } from "../../components/agent-elements/agent-chat.tsx";
import { EmptyStateHeader } from "../../components/agent-elements/empty-state-header.tsx";
import { CapabilityBadges } from "../../components/agent-elements/input/capability-badges.tsx";
import { ComposerSettingsMenu } from "../../components/agent-elements/input/composer-settings-menu.tsx";
import { InputBar } from "../../components/agent-elements/input-bar.tsx";
import { AuthProvider } from "../../contexts/auth-context.tsx";
import { ChatDisplayPrefs } from "../../src/components/chat/ChatDisplayPrefsProvider.tsx";
import { AppSidebar } from "../../src/components/layout/AppSidebar.tsx";
import { PageWrapper } from "../../src/components/layout/PageWrapper.tsx";
import { TabDndProvider } from "../../src/components/layout/tabDnd.tsx";
import { WindowNavigationCluster } from "../../src/components/layout/WindowNavigationCluster.tsx";
import { AppSurfaceProvider } from "../../src/contexts/app-surface-context.tsx";
import {
	ChatHistoryProvider,
	useChatHistoryContext,
} from "../../src/contexts/ChatHistoryContext.tsx";
import { SpacesProvider } from "../../src/contexts/SpacesContext.tsx";
import { SystemStatusProvider } from "../../src/contexts/SystemStatusContext.tsx";
import { TabsProvider } from "../../src/contexts/TabsContext.tsx";
import { getAgentIcon } from "../../src/lib/agent-logos.tsx";
import { hydrateSealedLocalStorage } from "../../src/lib/content-seal.ts";
import { queryClient } from "../../src/lib/query-client.ts";
import { windowChromeLayout } from "../../src/lib/window-chrome-layout.ts";
import { useWorkspaceStore } from "../../src/store/useWorkspaceStore.ts";
import { EntitlementProvider } from "./app-sidebar-entitlement.mock.tsx";
import "../../src/index.css";
import "../../src/pages/ChatPage.css";

type Screen = "signin" | "newchat" | "chat" | "settings";
const SCREENS: Screen[] = ["signin", "newchat", "chat", "settings"];

const params = new URLSearchParams(window.location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
const requested = params.get("screen") as Screen | null;
const screen: Screen =
	requested && SCREENS.includes(requested) ? requested : "newchat";
// Paint the theme before React mounts; next-themes (forcedTheme) keeps it.
document.documentElement.classList.add(theme);
document.documentElement.style.colorScheme = theme;

// ---------------------------------------------------------------------------
// Optional modules: present in the overhaul, absent from older checkouts.
// ---------------------------------------------------------------------------

interface CaptionButtonsProps {
	maximized: boolean;
	onClose: () => void;
	onMinimize: () => void;
	onToggleMaximize: () => void;
}
const captionModules = import.meta.glob<{
	WindowCaptionButtons?: ComponentType<CaptionButtonsProps>;
}>("../../src/components/shell/title-bar/window-caption-buttons.tsx", {
	eager: true,
});
const WindowCaptionButtons = Object.values(captionModules)[0]
	?.WindowCaptionButtons;
document.documentElement.dataset.proofCaptionButtons = WindowCaptionButtons
	? "present"
	: "missing";

const SettingsDialogHost = lazy(async () => {
	const [{ SettingsDialog }, { HotkeysProvider }, { DESKTOP_HOTKEYS }, router] =
		await Promise.all([
			import("../../src/components/settings/SettingsDialog.tsx"),
			import("@ryu/hotkeys/react"),
			import("../../src/lib/hotkeys/actions.ts"),
			import("react-router-dom"),
		]);
	const MemoryRouter = router.MemoryRouter;
	return {
		default: function Host() {
			return (
				<HotkeysProvider registry={DESKTOP_HOTKEYS}>
					<MemoryRouter>
						<SettingsDialog
							defaultSection="general"
							onOpenChange={() => undefined}
							open
						/>
					</MemoryRouter>
				</HotkeysProvider>
			);
		},
	};
});

// ---------------------------------------------------------------------------
// Example content
// ---------------------------------------------------------------------------

const PROJECT_PATH = "/Users/proof/Launch site";
const CHAT_ID = "chat-01";
const RyuIcon = getAgentIcon(undefined, "ryu");

function noop() {
	return undefined;
}

const REPLY = `## Getting started

Here is what I can do for you today:

- Read and edit files in your project
- Run commands and explain the output
- Draft messages, plans and docs

### Example

\`\`\`ts
export function greet(name: string) {
	return \`Hello, \${name}\`;
}
\`\`\`

Ask me anything to begin.`;

const MESSAGES: (UIMessage & { createdAt: string })[] = [
	{
		createdAt: "2026-11-30T04:00:00.000Z",
		id: "user-1",
		parts: [{ text: "Hi Ryu, what can you help me with?", type: "text" }],
		role: "user",
	},
	{
		createdAt: "2026-11-30T04:00:05.000Z",
		id: "assistant-1",
		parts: [{ text: REPLY, type: "text" }],
		role: "assistant",
	},
];

const agentSections = [
	{
		activeName: "Ryu",
		ariaLabel: "Select agent",
		items: [{ id: "ryu", name: "Ryu" }],
		key: "agent",
		label: "Agent",
		onChange: noop,
		value: "ryu",
	},
];

function ModelTrigger() {
	return (
		<button
			aria-label="Choose provider and model"
			className="composer-model-trigger max-w-44 truncate rounded-md px-2 py-1 text-muted-foreground text-xs hover:bg-muted/50 hover:text-foreground"
			title="Choose model"
			type="button"
		>
			<HugeiconsIcon
				aria-hidden="true"
				className="composer-model-icon size-3.5 shrink-0"
				icon={CpuIcon}
			/>
			<span className="composer-model-name truncate">Gemma 4 E2B</span>
		</button>
	);
}

const leftActions = (
	<div className="flex min-w-0 items-center gap-0.5">
		<div data-testid="chat-model-agent-picker">
			<ComposerSettingsMenu
				compact
				leading={<RyuIcon className="size-4 shrink-0" />}
				sections={agentSections}
			/>
			<ModelTrigger />
		</div>
		<CapabilityBadges
			capabilities={{ reasoning: true, tools: true, vision: false }}
			className="composer-capability-badges"
		/>
	</div>
);

// ---------------------------------------------------------------------------
// Window pieces
// ---------------------------------------------------------------------------

const chrome = windowChromeLayout({
	isMac: false,
	isMobile: false,
	nativeWindowChrome: true,
});

function CaptionButtons() {
	return WindowCaptionButtons ? (
		<WindowCaptionButtons
			maximized={false}
			onClose={noop}
			onMinimize={noop}
			onToggleMaximize={noop}
		/>
	) : null;
}

/** A stand-in tab pill with the title bar's tab metrics. */
function Tab({ active, label }: { active?: boolean; label: string }) {
	return (
		<div
			className={cn(
				"flex h-8 max-w-48 items-center truncate rounded-lg px-3 text-sm",
				active ? "bg-muted text-foreground" : "text-muted-foreground"
			)}
		>
			{label}
		</div>
	);
}

function TitleBarRow({ tabs }: { tabs: { active?: boolean; label: string }[] }) {
	return (
		<div
			className="absolute start-0 top-0 z-10 flex h-14 w-full items-center px-2 pt-2"
			data-tauri-drag-region
			data-testid="proof-titlebar"
		>
			<div
				className="relative z-10 flex h-full w-full flex-row items-center gap-2"
				data-tauri-drag-region
			>
				<div className="flex min-w-0 flex-1 items-center gap-1">
					{tabs.map((tab) => (
						<Tab active={tab.active} key={tab.label} label={tab.label} />
					))}
					<Button
						aria-label="New chat tab"
						className="ms-0.5 shrink-0"
						size="icon-sm"
						variant="ghost-muted"
					>
						<HugeiconsIcon className="size-4" icon={Add01Icon} />
					</Button>
				</div>
				<div aria-hidden className={cn("h-8 w-px", chrome.pageActionsMargin)} />
			</div>
		</div>
	);
}

function ChatStage({ empty }: { empty: boolean }) {
	return (
		<div className="chat-page-titlebar-owner relative h-full min-h-0 overflow-hidden">
			<ChatDisplayPrefs>
				<AgentChat
					classNames={{ messageList: "pt-[var(--ryu-titlebar-inset,3rem)]" }}
					conversationKey={empty ? undefined : CHAT_ID}
					currentUser={{ id: "me", name: "You" }}
					emptyStateHeader={
						<EmptyStateHeader
							logo={{ engine: null, kind: "single" }}
							sections={agentSections}
						/>
					}
					emptyStatePosition="center"
					messages={empty ? [] : MESSAGES}
					onBranch={noop}
					onEditMessage={noop}
					onRegenerateMessage={noop}
					onReply={noop}
					onSend={noop}
					onStop={noop}
					showCopyToolbar
					slots={{
						InputBar: (props) => (
							<InputBar
								{...props}
								compact={!empty}
								expandComposer
								leftActions={leftActions}
								voice={{ transcribe: async () => "" }}
								voiceMode={{ onStart: noop }}
							/>
						),
					}}
					statsModelName="Gemma 4 E2B"
					status="ready"
				/>
			</ChatDisplayPrefs>
		</div>
	);
}

function AppWindow({ empty }: { empty: boolean }) {
	const history = useChatHistoryContext();
	const wanted = empty ? null : CHAT_ID;
	const loaded = history.conversations.some((c) => c.id === CHAT_ID);
	useEffect(() => {
		if (loaded && history.activeConversationId !== wanted) {
			history.setActiveConversationId(wanted);
		}
	}, [history, loaded, wanted]);
	useEffect(() => {
		if (loaded) {
			document.documentElement.dataset.proofSidebarLoaded = "true";
		}
	}, [loaded]);
	const insetStyle = {
		"--ryu-titlebar-inset": "calc(var(--spacing) * 14)",
	} as CSSProperties;
	return (
		<SystemStatusProvider>
			<SidebarProvider defaultOpen>
				<AppSidebar
					activeConversationId={history.activeConversationId}
					onDeleteConversation={noop}
					onNewConversation={noop}
					onSelectConversation={(id) => history.setActiveConversationId(id)}
				/>
				<SidebarInset
					className="relative flex flex-col overflow-hidden"
					style={insetStyle}
				>
					<ChatStage empty={empty} />
					<TitleBarRow
						tabs={
							empty
								? [{ active: true, label: "New chat" }]
								: [
										{ active: true, label: "Getting started with Ryu" },
										{ label: "New chat" },
									]
						}
					/>
				</SidebarInset>
			</SidebarProvider>
			<WindowNavigationCluster
				canGoBack={!empty}
				canGoForward={false}
				isMac={false}
				isMobile={false}
				navClusterPosition={chrome.navClusterPosition}
				onGoBack={noop}
				onGoForward={noop}
				onSearch={noop}
				onToggleSidebar={noop}
				sidebarShown
			/>
		</SystemStatusProvider>
	);
}

function SignIn() {
	useEffect(() => {
		document.documentElement.dataset.proofReady = "true";
	}, []);
	return (
		<div className="size-full" data-tauri-drag-region="true">
			<LoginView coreReady onSignIn={noop} />
		</div>
	);
}

function ShellProviders({ children }: { children: ReactNode }) {
	return (
		<QueryClientProvider client={queryClient}>
			<TooltipProvider delay={0}>
				<TabsProvider initialTab={{ path: "/chat", title: "Chat" }}>
					<TabDndProvider>
						<ChatHistoryProvider>
							<SpacesProvider>{children}</SpacesProvider>
						</ChatHistoryProvider>
					</TabDndProvider>
				</TabsProvider>
			</TooltipProvider>
		</QueryClientProvider>
	);
}

function ProofSurface() {
	const body =
		screen === "signin" ? (
			<PageWrapper>
				<SignIn />
			</PageWrapper>
		) : (
			<ShellProviders>
				<PageWrapper>
					<AppWindow empty={screen !== "chat"} />
				</PageWrapper>
				{screen === "settings" ? (
					<Suspense fallback={null}>
						<SettingsDialogHost />
					</Suspense>
				) : null}
			</ShellProviders>
		);
	return (
		<EntitlementProvider>
			<AuthProvider>
				<I18nProvider>
					<ThemeProvider
						attribute="class"
						defaultTheme={theme}
						enableSystem={false}
						forcedTheme={theme}
					>
						<AppSurfaceProvider surface="desktop">
							<CaptionButtons />
							{body}
						</AppSurfaceProvider>
					</ThemeProvider>
				</I18nProvider>
			</AuthProvider>
		</EntitlementProvider>
	);
}

queryClient.clear();
useWorkspaceStore.setState({
	folder: null,
	projectNames: { [PROJECT_PATH]: "Launch site" },
	projects: [
		{ folders: [PROJECT_PATH], id: "proof-project", name: "Launch site" },
	],
	recentFolders: [PROJECT_PATH],
});

const root = document.getElementById("root");
if (!root) {
	throw new Error("App screens proof root is missing");
}
hydrateSealedLocalStorage()
	.then(() => createRoot(root).render(<ProofSurface />))
	.catch((error: unknown) => {
		root.textContent = `Proof failed to start: ${String(error)}`;
	});
