// The Activity tab's body moved out of `agent-edit-settings-form.tsx` unchanged.
// These pin what the form relied on: the order of the views, their labels, and
// that a host with no view gets no tab.

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	agentActivityViews,
	buildAgentActivityPanel,
} from "./agent-edit-activity-panel.tsx";

const ALL = {
	calendarPanel: <div>Calendar body</div>,
	evalsPanel: <div>Evals body</div>,
	historyPanel: <div>History body</div>,
	observabilityPanel: <div>Observability body</div>,
	optimizationsPanel: <div>Optimizations body</div>,
	passportPanel: <div>Passport body</div>,
};

describe("the Activity tab's views", () => {
	test("keep their order and labels", () => {
		expect(
			agentActivityViews(ALL).map((view) => [view.id, view.label])
		).toEqual([
			["passport", "Agent passport"],
			["observability", "Observability"],
			["evals", "Quality tests"],
			["optimizations", "Optimizations"],
			["history", "Run history"],
			["calendar", "Calendar"],
		]);
	});

	test("leave out a view the host did not supply", () => {
		expect(
			agentActivityViews({
				evalsPanel: ALL.evalsPanel,
				historyPanel: ALL.historyPanel,
			}).map((view) => view.id)
		).toEqual(["evals", "history"]);
	});

	test("no view means no panel, so the form shows no Activity tab", () => {
		expect(buildAgentActivityPanel({})).toBeNull();
	});

	test("the panel opens on the first view and lists every label", () => {
		const html = renderToStaticMarkup(
			<div>{buildAgentActivityPanel(ALL)}</div>
		);
		expect(html).toContain("Passport body");
		expect(html).not.toContain("Calendar body");
		for (const label of [
			"Agent passport",
			"Observability",
			"Quality tests",
			"Optimizations",
			"Run history",
			"Calendar",
		]) {
			expect(html).toContain(`>${label}<`);
		}
	});
});
