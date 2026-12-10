// apps/desktop/src/components/chat/ThreadSessionsPanel.tsx
//
// Sessions in the thread bar: the button, and the panel it opens over the nest
// the open thread sits in. The panel has two views of the same tree:
//   - List: the indented list (`ThreadTreeList`), the view it opens with;
//   - Graph: the nest as a picture read top down (`ThreadTreeGraph`), with a
//     box per thread and a line from each thread to the sessions it spawned.
// The tree is loaded when the panel opens and asked for again while it stays
// open (`useThreadTree`), so a session that starts, waits, finishes or fails
// shows without closing the panel. The run status this desktop already holds
// for a thread wins over Core's row when it is at least as new.
//
// The graph and its canvas library load only when the Graph view is first
// chosen, so a chat that never opens it does not pay for it.

import { errorText } from "@ryu/i18n/error-text";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@ryu/ui/components/popover.tsx";
import {
	ToggleGroup,
	ToggleGroupItem,
} from "@ryu/ui/components/toggle-group.tsx";
import { cn } from "@ryu/ui/lib/utils.ts";
import { lazy, Suspense, useMemo, useState } from "react";
import { ThreadTreeList } from "@/src/components/chat/ThreadTreeList.tsx";
import { useThreadTree } from "@/src/components/chat/use-thread-tree.ts";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import { withLocalRunStatus } from "@/src/lib/subagent-graph-layout.ts";
import { buildSubagentTree } from "@/src/lib/subagent-tree.ts";
import type { Conversation } from "@/types/chat.ts";

const ThreadTreeGraph = lazy(() =>
	import("@/src/components/chat/ThreadTreeGraph.tsx").then((module) => ({
		default: module.ThreadTreeGraph,
	}))
);

/** The two views of the nest. */
export type SessionsView = "graph" | "list";

/** The frame the graph gets while its code loads, so the panel does not jump. */
const GRAPH_PLACEHOLDER_CLASS =
	"h-[min(28rem,60vh)] w-full rounded-lg border border-border bg-muted/20";

export function ThreadSessionsPanel({
	agentName,
	conversation,
	conversations,
	initialView = "list",
	onOpenConversation,
	sessionCount,
	target,
}: {
	/** Resolve an agent id to its display name. */
	agentName: (id: string) => string | undefined;
	conversation: Conversation;
	conversations: readonly Conversation[];
	/** The view the panel opens with. */
	initialView?: SessionsView;
	onOpenConversation: (conversationId: string, title?: string) => void;
	/** How many sessions the open thread spawned, as this desktop knows it. */
	sessionCount: number;
	target: ApiTarget;
}) {
	const tl = useLiteralMessages();
	const [open, setOpen] = useState(false);
	const [view, setView] = useState<SessionsView>(initialView);
	const { error, tree: loaded } = useThreadTree({ conversation, open, target });
	// A tree loaded for another nest says nothing about this thread.
	const tree = useMemo(
		() =>
			loaded?.nodes.some((node) => node.conversation.id === conversation.id)
				? loaded
				: null,
		[conversation.id, loaded]
	);
	const roots = useMemo(
		() =>
			buildSubagentTree(
				withLocalRunStatus(tree?.nodes ?? [], conversations),
				agentName
			),
		[agentName, conversations, tree]
	);
	// Loaded, and it holds nothing but the thread itself.
	const isEmpty = tree !== null && tree.nodes.length <= 1;
	const loadError = error
		? errorText(error.cause, tl("Couldn't load sessions."))
		: null;

	return (
		<Popover onOpenChange={(next) => setOpen(next)}>
			<PopoverTrigger
				render={
					<Button data-testid="sessions-trigger" size="xs" variant="ghost">
						{sessionCount
							? tl("Sessions ({sessionCount})", {
									sessionCount: String(sessionCount),
								})
							: tl("Sessions")}
					</Button>
				}
			/>
			<PopoverContent
				align="end"
				className={cn(
					view === "graph" && !isEmpty
						? "w-[min(46rem,calc(100vw-2rem))]"
						: "w-80"
				)}
			>
				<div
					className="flex flex-col gap-1"
					data-testid="sessions-panel"
					data-view={view}
				>
					<div className="flex h-7 items-center justify-between gap-2 ps-2">
						<p className="font-semibold text-sm">{tl("Sessions")}</p>
						{isEmpty ? null : (
							<ToggleGroup
								appearance="segmented"
								aria-label={tl("View")}
								data-testid="sessions-view"
								multiple={false}
								onValueChange={(values: string[]) => {
									const next = values[0];
									if (next === "graph" || next === "list") {
										setView(next);
									}
								}}
								spacing={0}
								value={[view]}
								variant="default"
							>
								<ToggleGroupItem
									className="h-6 px-2"
									data-testid="sessions-view-list"
									density="segmented"
									value="list"
								>
									{tl("List")}
								</ToggleGroupItem>
								<ToggleGroupItem
									className="h-6 px-2"
									data-testid="sessions-view-graph"
									density="segmented"
									value="graph"
								>
									{tl("Graph")}
								</ToggleGroupItem>
							</ToggleGroup>
						)}
					</div>
					{loadError ? (
						<p
							className="text-(length:--text-detail) px-2 text-status-destructive"
							role="alert"
						>
							{loadError}
						</p>
					) : null}
					{isEmpty && !loadError ? (
						<p className="text-(length:--text-detail) px-2 text-muted-foreground">
							{tl("No sessions yet. Delegated work appears here.")}
						</p>
					) : null}
					{!isEmpty && view === "list" ? (
						<ThreadTreeList
							currentId={conversation.id}
							onOpenConversation={onOpenConversation}
							roots={roots}
							truncated={tree?.truncated}
						/>
					) : null}
					{!isEmpty && view === "graph" ? (
						<Suspense
							fallback={
								<div aria-hidden="true" className={GRAPH_PLACEHOLDER_CLASS} />
							}
						>
							{tree ? (
								<ThreadTreeGraph
									currentId={conversation.id}
									onOpenConversation={onOpenConversation}
									roots={roots}
									truncated={tree.truncated}
								/>
							) : (
								<div aria-hidden="true" className={GRAPH_PLACEHOLDER_CLASS} />
							)}
						</Suspense>
					) : null}
				</div>
			</PopoverContent>
		</Popover>
	);
}
