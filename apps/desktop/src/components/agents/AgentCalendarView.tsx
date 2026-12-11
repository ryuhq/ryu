import { useMemo } from "react";
import { CalendarContent } from "@/src/components/calendar/CalendarContent.tsx";
import { useRoutineEditor } from "@/src/components/routines/use-routine-editor.tsx";
import { useAgents } from "@/src/hooks/useAgents.ts";
import { useSchedules } from "@/src/hooks/useSchedules.ts";
import { useWorkflows } from "@/src/hooks/useWorkflows.ts";

interface AgentCalendarViewProps {
	agentId: string;
}

export function AgentCalendarView({ agentId }: AgentCalendarViewProps) {
	const { jobs, loading, error, reload } = useSchedules();
	const { workflows } = useWorkflows();
	const { agents } = useAgents();
	const activeAgents = useMemo(
		() => agents.filter((agent) => agent.lifecycleStatus === "active"),
		[agents]
	);
	// The one routine editor, starting on this agent. The Agent picker stays,
	// as the calendar's create form always let the user choose the agent, and a
	// save reloads the list from Core as that form did.
	const editor = useRoutineEditor({
		agents: activeAgents,
		onSaved: () => {
			reload().catch(() => undefined);
		},
	});

	const workflowNames = useMemo(
		() => new Map(workflows.map((w): [string, string] => [w.id, w.name])),
		[workflows]
	);

	const agentJobs = useMemo(
		() =>
			jobs.filter(
				(j) => j.target.type === "agent" && j.target.agentId === agentId
			),
		[jobs, agentId]
	);

	return (
		<>
			<CalendarContent
				emptyDescription="Create a routine to run this agent on its own."
				emptyTitle="No routines scheduled"
				error={error}
				jobs={agentJobs}
				loading={loading}
				onNewRoutine={() => editor.openNew({ agentId })}
				onReload={reload}
				workflowNames={workflowNames}
			/>
			{editor.editor}
		</>
	);
}
