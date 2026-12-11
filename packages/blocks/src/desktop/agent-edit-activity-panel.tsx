"use client";

import {
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
} from "@ryu/ui/components/tabs";
import type { ReactNode } from "react";
import type { AgentSettingsFormProps } from "./agent-edit-form-types.ts";

interface ActivityView {
	content: ReactNode;
	id: string;
	label: string;
}

/** The injected read-only views a host supplied, in the order the tab shows them. */
export function agentActivityViews(
	props: Pick<
		AgentSettingsFormProps,
		| "calendarPanel"
		| "evalsPanel"
		| "historyPanel"
		| "observabilityPanel"
		| "optimizationsPanel"
		| "passportPanel"
	>
): ActivityView[] {
	const views: ActivityView[] = [];
	if (props.passportPanel) {
		views.push({
			content: props.passportPanel,
			id: "passport",
			label: "Agent passport",
		});
	}
	if (props.observabilityPanel) {
		views.push({
			content: props.observabilityPanel,
			id: "observability",
			label: "Observability",
		});
	}
	if (props.evalsPanel) {
		views.push({
			content: props.evalsPanel,
			id: "evals",
			label: "Quality tests",
		});
	}
	if (props.optimizationsPanel) {
		views.push({
			content: props.optimizationsPanel,
			id: "optimizations",
			label: "Optimizations",
		});
	}
	if (props.historyPanel) {
		views.push({
			content: props.historyPanel,
			id: "history",
			label: "Run history",
		});
	}
	if (props.calendarPanel) {
		views.push({
			content: props.calendarPanel,
			id: "calendar",
			label: "Calendar",
		});
	}
	return views;
}

/**
 * The Activity tab's body, or null when the host supplied none of its views.
 *
 * Evals, Calendar and History are all read-only views of what the agent has
 * already done, so they share one "Activity" tab with an inner strip instead of
 * spending three pills of the top-level tab bar.
 */
export function buildAgentActivityPanel(
	props: Parameters<typeof agentActivityViews>[0]
): ReactNode {
	const views = agentActivityViews(props);
	const first = views[0];
	if (!first) {
		return null;
	}
	return (
		<Tabs defaultValue={first.id} spacing="comfortable">
			<TabsList variant="line">
				{views.map((view) => (
					<TabsTrigger key={view.id} value={view.id}>
						{view.label}
					</TabsTrigger>
				))}
			</TabsList>
			{views.map((view) => (
				<TabsContent key={view.id} layout="agent-activity" value={view.id}>
					{view.content}
				</TabsContent>
			))}
		</Tabs>
	);
}
