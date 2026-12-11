// apps/desktop/src/pages/RoutinesPage.tsx
//
// The one Routines page (`/routines`): every routine of every agent, its
// calendar and its run history, with one "New routine" button and the one
// routine editor. A routine is one of Core's scheduled jobs.

import {
	CalendarCheckIn01Icon,
	PlusSignIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { SkeletonRows } from "@ryu/ui/components/skeleton.tsx";
import {
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
} from "@ryu/ui/components/tabs.tsx";
import {
	effectiveTimeZone,
	useTimezoneRevision,
} from "@ryu/ui/lib/timezone.ts";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { ErrorLine } from "@/src/components/agents/shared/error-line.tsx";
import { QuietEmpty } from "@/src/components/agents/shared/quiet-empty.tsx";
import { CalendarContent } from "@/src/components/calendar/CalendarContent.tsx";
import { RoutinesHistoryTab } from "@/src/components/routines/routines-history-tab.tsx";
import { RoutinesListTab } from "@/src/components/routines/routines-list-tab.tsx";
import { useRoutineActions } from "@/src/components/routines/use-routine-actions.tsx";
import { useRoutineEditor } from "@/src/components/routines/use-routine-editor.tsx";
import {
	PageBody,
	PageMoreMenu,
	PageTop,
} from "@/src/components/views/page-layout.tsx";
import { useChatHistoryContext } from "@/src/contexts/ChatHistoryContext.tsx";
import {
	useCurrentTabId,
	useTabSelector,
} from "@/src/contexts/TabsContext.tsx";
import { useAgents } from "@/src/hooks/useAgents.ts";
import { useSchedules } from "@/src/hooks/useSchedules.ts";
import { useTabViewMode } from "@/src/hooks/useTabViewMode.ts";
import { useWorkflows } from "@/src/hooks/useWorkflows.ts";
import type { ScheduledJob } from "@/src/lib/api/schedules.ts";
import {
	hasSystemJobs,
	ROUTINES_TABS,
	type RoutinesTab,
	routineKind,
	routinesTab,
	visibleRoutines,
} from "@/src/lib/routines/routines-model.ts";

/** Per desktop tab, the chosen Routines tab survives a relaunch. */
const TAB_STORAGE_KEY = "ryu:routines-tab";

export default function RoutinesPage() {
	const tl = useLiteralMessages();
	useTimezoneRevision();
	const tabId = useCurrentTabId();
	const openTab = useTabSelector((state) => state.openTab);
	const { setActiveConversationId } = useChatHistoryContext();
	const { create, error, jobs, loading, reload, remove, runNow, update } =
		useSchedules();
	const { agents } = useAgents();
	const { workflows } = useWorkflows();
	const [storedTab, setStoredTab] = useTabViewMode<RoutinesTab>({
		defaultMode: "routines",
		storageKey: TAB_STORAGE_KEY,
		tabKey: tabId ?? "routines",
		validModes: ROUTINES_TABS,
	});
	const tab = routinesTab(storedTab);
	const [showSystemJobs, setShowSystemJobs] = useState(false);

	const activeAgents = useMemo(
		() => agents.filter((agent) => agent.lifecycleStatus === "active"),
		[agents]
	);
	const agentsById = useMemo(
		() => new Map(agents.map((agent) => [agent.id, agent])),
		[agents]
	);
	const workflowNames = useMemo(
		() => new Map(workflows.map((w): [string, string] => [w.id, w.name])),
		[workflows]
	);
	const shownJobs = useMemo(
		() => visibleRoutines(jobs, showSystemJobs),
		[jobs, showSystemJobs]
	);
	// Names a routine's agent in the editor when that agent is no longer active.
	const agentName = useCallback(
		(agentId: string) => agentsById.get(agentId)?.name,
		[agentsById]
	);
	const editor = useRoutineEditor({
		agentName,
		agents: activeAgents,
		create,
		update,
	});
	const actions = useRoutineActions({ remove, runNow, update });

	const openJob = (job: ScheduledJob) => {
		const kind = routineKind(job);
		if (kind === "workflow" && job.target.type === "workflow") {
			// A workflow owns its schedule trigger: this page only opens the
			// workflow and never pauses, runs or deletes the trigger.
			openTab(`/workflows/${encodeURIComponent(job.target.workflowId)}`, {
				title: workflowNames.get(job.target.workflowId),
			});
			return;
		}
		if (kind === "agent") {
			editor.openEdit(job);
		}
	};
	const openChat = (conversationId: string) => {
		setActiveConversationId(conversationId);
		openTab("/chat", { conversationId });
	};
	const openNew = () => editor.openNew();
	const retry = () => {
		reload().catch(() => undefined);
	};

	const systemJobsAvailable = hasSystemJobs(jobs);
	let body: ReactNode;
	if (loading && jobs.length === 0) {
		body = <SkeletonRows rows={6} spacing="library" />;
	} else if (error && jobs.length === 0) {
		body = (
			<QuietEmpty
				action={
					<Button
						loading={loading}
						onClick={retry}
						size="sm"
						variant="outline"
					>
						Try again
					</Button>
				}
				description={error}
				icon={CalendarCheckIn01Icon}
				title="Could not load routines"
			/>
		);
	} else {
		body = (
			<>
				<TabsContent value="routines">
					<RoutinesListTab
						actions={actions}
						agentsById={agentsById}
						jobs={shownJobs}
						onEdit={openJob}
						onNew={openNew}
						workflowNames={workflowNames}
					/>
				</TabsContent>
				<TabsContent value="calendar">
					<div className="h-[70vh] min-h-[28rem] overflow-hidden rounded-lg border">
						{/* A failed refresh is the notice above the tabs; the calendar stays. */}
						<CalendarContent
							defaultView="week"
							error={null}
							jobs={shownJobs}
							loading={loading}
							onNewRoutine={openNew}
							onOpenJob={(jobId) => {
								const job = jobs.find((item) => item.id === jobId);
								if (job) {
									openJob(job);
								}
							}}
							onReload={reload}
							showSystemJobs={showSystemJobs}
							workflowNames={workflowNames}
						/>
					</div>
				</TabsContent>
				<TabsContent value="history">
					<RoutinesHistoryTab
						agentsById={agentsById}
						jobs={shownJobs}
						onOpenChat={openChat}
						workflowNames={workflowNames}
					/>
				</TabsContent>
			</>
		);
	}

	return (
		<PageBody width="wide">
			<PageTop
				actions={
					<>
						<Button onClick={openNew} size="sm">
							<HugeiconsIcon className="size-4" icon={PlusSignIcon} />
							New routine
						</Button>
						<PageMoreMenu
							items={[
								{
									id: "refresh",
									label: tl("Refresh"),
									onSelect: retry,
								},
								...(systemJobsAvailable
									? [
											{
												id: "system-jobs",
												label: showSystemJobs
													? tl("Hide system jobs")
													: tl("Show system jobs"),
												onSelect: () => setShowSystemJobs((value) => !value),
											},
										]
									: []),
							]}
						/>
					</>
				}
				subtitle={tl("Times in {timeZone}", {
					timeZone: effectiveTimeZone(),
				})}
				title="Routines"
			/>
			<Tabs
				onValueChange={(next: string) => setStoredTab(routinesTab(next))}
				value={tab}
			>
				<TabsList
					aria-label={tl("Routines views")}
					manageLayout={false}
					variant="pills"
				>
					<TabsTrigger value="routines">Routines</TabsTrigger>
					<TabsTrigger value="calendar">Calendar</TabsTrigger>
					<TabsTrigger value="history">History</TabsTrigger>
				</TabsList>
				{/* A refresh that fails while routines are on screen keeps them there. */}
				{error && jobs.length > 0 ? (
					<div className="mt-3" data-testid="routines-refresh-error">
						<ErrorLine message={error} onRetry={retry} />
					</div>
				) : null}
				<div className="mt-4">{body}</div>
			</Tabs>
			{editor.editor}
			{actions.deleteDialog}
		</PageBody>
	);
}
