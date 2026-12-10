import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createCrmClient } from "@/src/lib/api/crm.ts";
import { Insights } from "./Insights.tsx";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

// Tasks and summary load; the pipeline report answers with `status`.
function serve(pipelineStatus: number, pipelineError: string) {
	globalThis.fetch = Object.assign(
		(input: Parameters<typeof fetch>[0]) => {
			const url = String(input instanceof Request ? input.url : input);
			if (url.includes("/reports/pipeline")) {
				return Promise.resolve(
					Response.json({ error: pipelineError }, { status: pipelineStatus })
				);
			}
			if (url.includes("/summary")) {
				return Promise.resolve(
					Response.json({
						open_tasks: 0,
						overdue_tasks: 0,
						recent_activity: [],
						total_records: 3,
					})
				);
			}
			return Promise.resolve(
				Response.json({
					items: [],
					has_more: false,
					limit: 25,
					offset: 0,
					total: 0,
				})
			);
		},
		{ preconnect: realFetch.preconnect }
	);
}

async function renderInsights() {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	const client = createCrmClient({ url: "http://crm.test", token: "t" });
	await act(() => {
		root.render(<Insights client={client} onOpenRecord={() => undefined} />);
	});
	// The Refresh button is disabled until the load settles.
	const refresh = () =>
		[...host.querySelectorAll("button")].find((button) =>
			button.textContent?.includes("Refresh")
		);
	for (let tick = 0; tick < 50 && refresh()?.disabled !== false; tick++) {
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
	}
	return {
		text: host.textContent ?? "",
		async unmount() {
			await act(() => root.unmount());
			host.remove();
		},
	};
}

test("a pipeline report that fails is shown, not read as no pipeline", async () => {
	serve(500, "Pipeline report failed");
	const view = await renderInsights();
	expect(view.text).toContain("Pipeline report failed");
	await view.unmount();
});

test("a node with no status field still shows no pipeline and no error", async () => {
	serve(400, '"Deals" has no status field to report on');
	const view = await renderInsights();
	expect(view.text).not.toContain("no status field");
	expect(view.text).not.toContain("Pipeline");
	await view.unmount();
});
