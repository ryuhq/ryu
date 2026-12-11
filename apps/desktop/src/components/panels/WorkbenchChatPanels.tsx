// apps/desktop/src/components/panels/WorkbenchChatPanels.tsx
//
// A chat's panels when the workbench frame is mounted. The chat no longer
// keeps docks of its own: every panel request (Files, Changes, Context, a
// subagent, an artifact, the inspector …) opens or focuses a workbench tab in
// the shared Right/Bottom panes, and the chat publishes its live data for those
// tabs to read. Only the chat column and its Pinned summary render here.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	useCurrentTabId,
	useTabsContext,
} from "@/src/contexts/TabsContext.tsx";
import type { ArtifactView } from "@/src/lib/live-artifacts.ts";
import { emptyWorkspaceSessionState } from "@/src/lib/workspace-session.ts";
import { usePublishConversationPanelSource } from "@/src/workbench/conversation-panel-registry.ts";
import {
	hasDockSessionTabs,
	migrateDockSession,
} from "@/src/workbench/dock-migration.ts";
import { ARTIFACT_PANEL_PREFIX } from "@/src/workbench/shell-panels.ts";
import type { WorkbenchDockBridge } from "@/src/workbench/workbench-dock-bridge.tsx";
import type { SubagentView, WorkspacePanelsProps } from "./WorkspacePanels.tsx";
import { PinnedSummarySlot } from "./workspace-panels/pinned-summary-slot.tsx";

/**
 * Run `handle` once per new request. The request present at mount is old
 * (the chat keeps its last request in state), so it never replays.
 */
function useNewRequest<T extends { nonce: number }>(
	request: T | null | undefined,
	handle: (request: T) => void
): void {
	const handled = useRef(request?.nonce);
	const handleRef = useRef(handle);
	handleRef.current = handle;
	useEffect(() => {
		if (!request || handled.current === request.nonce) {
			return;
		}
		handled.current = request.nonce;
		handleRef.current(request);
	}, [request]);
}

export function WorkbenchChatPanels({
	agentActivityPanel,
	agentActivityRequest,
	artifactRequest,
	bridge,
	children,
	collectionRequest,
	contextRequest,
	contextView,
	cowork,
	fileReviewRequest,
	fileSearchRequest,
	folder,
	inspectorRequest,
	renderPinnedSummary,
	subagentRequest,
}: WorkspacePanelsProps & { bridge: WorkbenchDockBridge }) {
	const { openPanel } = bridge;
	const { tabs: windowTabs, updateTabWorkspaceSession } = useTabsContext();
	const currentTabId = useCurrentTabId();
	const currentWindowTab = windowTabs.find((tab) => tab.id === currentTabId);
	const conversationId = contextView?.conversationId ?? null;
	const conversationTitle = currentWindowTab?.title || "Chat";
	const conversation = useMemo(
		() =>
			conversationId
				? { id: conversationId, title: conversationTitle }
				: undefined,
		[conversationId, conversationTitle]
	);

	const [subagentView, setSubagentView] = useState<SubagentView | null>(null);
	const [inspectorView, setInspectorView] = useState<unknown>(null);
	const [artifacts, setArtifacts] = useState<
		Readonly<Record<string, ArtifactView>>
	>({});
	const clearSubagentView = useCallback(() => setSubagentView(null), []);
	useEffect(() => {
		setSubagentView(null);
	}, [cowork?.runId]);

	const source = useMemo(
		() => ({
			agentActivityPanel,
			artifacts,
			contextView: contextView ?? null,
			cowork,
			inspectorView,
			onClearSubagentView: clearSubagentView,
			subagentView,
		}),
		[
			agentActivityPanel,
			artifacts,
			clearSubagentView,
			contextView,
			cowork,
			inspectorView,
			subagentView,
		]
	);
	usePublishConversationPanelSource(conversationId, source);

	// The chat keeps focus (and its title bar actions) while its panels open
	// beside it.
	const openChatPanel = (id: string, label: string) => {
		if (conversation) {
			openPanel(
				{ conversation, id, label, region: "right" },
				{ preserveFocus: true }
			);
		}
	};
	const projectFolder = folder ?? undefined;

	useNewRequest(fileSearchRequest, () => {
		openPanel(
			{ id: "files", label: "Files", region: "right" },
			{ folder: projectFolder, preserveFocus: true }
		);
	});
	useNewRequest(fileReviewRequest, (request) => {
		openPanel(
			{ id: "codereview", label: "Changes", region: "right" },
			{
				folder: projectFolder,
				nonce: request.nonce,
				preserveFocus: true,
				reviewPaths: request.paths,
			}
		);
	});
	useNewRequest(subagentRequest, (request) => {
		setSubagentView({ id: request.id, nonce: request.nonce });
		openChatPanel("subagents", "Subagents");
	});
	useNewRequest(artifactRequest, ({ artifact }) => {
		setArtifacts((current) => ({ ...current, [artifact.id]: artifact }));
		openChatPanel(`${ARTIFACT_PANEL_PREFIX}${artifact.id}`, artifact.title);
	});
	useNewRequest(inspectorRequest, ({ part }) => {
		setInspectorView(part);
		openChatPanel("inspector", "Inspector");
	});
	useNewRequest(contextRequest, () => openChatPanel("context", "Context"));
	useNewRequest(agentActivityRequest, () =>
		openChatPanel("agent-activity", "Agent activity")
	);
	useNewRequest(collectionRequest, ({ kind }) => {
		if (kind === "subagents") {
			setSubagentView(null);
		}
		openChatPanel(kind, kind === "sources" ? "Sources" : "Subagents");
	});

	// Move the chat's saved dock tabs into the workbench once.
	const migratedRef = useRef(false);
	const session = currentWindowTab?.workspaceSession;
	useEffect(() => {
		if (migratedRef.current || !currentTabId || !hasDockSessionTabs(session)) {
			return;
		}
		migratedRef.current = true;
		migrateDockSession(session, { conversation, folder, openPanel });
		updateTabWorkspaceSession(currentTabId, emptyWorkspaceSessionState());
	}, [
		conversation,
		currentTabId,
		folder,
		openPanel,
		session,
		updateTabWorkspaceSession,
	]);

	return (
		<div className="relative flex h-full flex-col overflow-hidden">
			<PinnedSummarySlot renderPinnedSummary={renderPinnedSummary}>
				{children}
			</PinnedSummarySlot>
		</div>
	);
}
