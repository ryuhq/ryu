// Proof page for the one Routines page (`/routines`) and the agent editor's
// Triggers tab after it. A local fixture answers Core's `/heartbeat/jobs` and
// `/workflows` with three agents, an active, a paused and a failed routine, a
// workflow schedule trigger, a system job and runs in history. One routine
// keeps its clock in another zone than the page shows, and the fixture can
// fail the list request on demand (`__routinesHubFixture.failJobs`).
//
//   ?view=agent     the agent editor's Routines panel instead of the page
//   ?empty=1        no routines at all
//   ?theme=dark     dark theme
//   ?locale=ar      the Arabic catalog, right to left
import { I18nProvider } from "@ryu/i18n/react";
import { isNativeText } from "@ryu/ui/lib/native-primitive-observation.ts";
import { createRoot } from "react-dom/client";
import { AgentRoutinesPanel } from "@/src/components/agents/AgentRoutinesPanel.tsx";
import { TabsContext } from "@/src/contexts/TabsContext.tsx";
import RoutinesPage from "@/src/pages/RoutinesPage.tsx";
import { createTabsProofContext } from "./tabs-proof-context.ts";
import "../../src/index.css";

const params = new URLSearchParams(window.location.search);
const empty = params.get("empty") === "1";
const arabic = params.get("locale") === "ar";
if (params.get("theme") === "dark") {
	document.documentElement.classList.add("dark");
}
if (arabic) {
	document.documentElement.dir = "rtl";
	document.documentElement.lang = "ar";
}

const now = Date.now();
const HOUR = 60 * 60 * 1000;

function run(outcome: "failure" | "success", hoursAgo: number, runId: string | null) {
	const started = new Date(now - hoursAgo * HOUR);
	return {
		error: outcome === "failure" ? "Browser provider was unavailable" : null,
		finished_at: new Date(started.getTime() + 2 * 60 * 1000).toISOString(),
		outcome,
		run_id: runId,
		started_at: started.toISOString(),
	};
}

function stamp(hoursAgo: number) {
	return new Date(now - hoursAgo * HOUR).toISOString();
}

type FixtureJob = Record<string, unknown> & { enabled: boolean; id: string };

let jobs: FixtureJob[] = empty
	? []
	: [
			{
				created_at: stamp(96),
				enabled: true,
				history: [
					run("success", 28, "agentrun_brief_1"),
					run("success", 4, "agentrun_brief_2"),
				],
				id: "routine-morning-brief",
				last_outcome: "success",
				last_run_at: stamp(4),
				name: "Morning research brief with a very long name that truncates",
				require_approval: false,
				schedule: { kind: "cron", expr: "0 9 * * 1-5", tz: "UTC" },
				target: {
					agent_id: "agent-research",
					prompt: "Summarize what changed overnight.",
					type: "agent",
				},
				updated_at: stamp(4),
			},
			{
				created_at: stamp(72),
				enabled: true,
				history: [run("failure", 3, null)],
				id: "routine-release-watch",
				last_outcome: "failure",
				last_run_at: stamp(3),
				name: "Release watch",
				require_approval: true,
				schedule: { kind: "every", interval: "2h" },
				target: {
					agent_id: "agent-release",
					conversation_id: "chat-release-notes",
					prompt: "Check the release board.",
					type: "agent",
				},
				updated_at: stamp(3),
			},
			{
				created_at: stamp(48),
				enabled: false,
				history: [],
				id: "routine-weekly-review",
				last_outcome: null,
				last_run_at: null,
				name: "Weekly planning review",
				require_approval: false,
				schedule: {
					kind: "cron",
					expr: "30 16 * * 5",
					tz: "Asia/Singapore",
				},
				target: {
					agent_id: "agent-ops",
					prompt: "Prepare the weekly planning review.",
					type: "agent",
				},
				updated_at: stamp(48),
			},
			{
				created_at: stamp(200),
				enabled: true,
				history: [run("success", 10, "wfrun-nightly-1")],
				id: "wf-sched-flow-nightly-0",
				last_outcome: "success",
				last_run_at: stamp(10),
				name: "flow-nightly schedule",
				require_approval: false,
				schedule: { kind: "cron", expr: "0 2 * * *", tz: "UTC" },
				target: { type: "workflow", workflow_id: "flow-nightly", input: {} },
				updated_at: stamp(10),
			},
			{
				created_at: stamp(500),
				enabled: true,
				history: [],
				id: "core-identity-health",
				last_outcome: null,
				last_run_at: null,
				name: "Identity vault health",
				require_approval: false,
				schedule: { kind: "every", interval: "1h" },
				target: { type: "identity_health" },
				updated_at: stamp(500),
			},
		];

interface RecordedRequest {
	body: unknown;
	method: string;
	path: string;
}
const requests: RecordedRequest[] = [];
const openedTabs: string[] = [];
/** `failJobs`: answer list requests with an error, as an unreachable Core does. */
const fixture = { failJobs: false, openedTabs, requests };
Reflect.set(window, "__routinesHubFixture", fixture);

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});
}

window.fetch = async (input, init) => {
	const url = new URL(
		isNativeText(input) ? input : input instanceof URL ? input.href : input.url,
		window.location.origin
	);
	const method = init?.method ?? "GET";
	const body = init?.body ? JSON.parse(String(init.body)) : null;
	requests.push({ body, method, path: url.pathname });
	if (url.pathname === "/workflows") {
		return json({
			workflows: [{ edges: [], id: "flow-nightly", name: "Nightly sync", nodes: [], triggers: [] }],
		});
	}
	if (url.pathname === "/heartbeat/jobs" && method === "GET") {
		if (fixture.failJobs) {
			return json({ error: "Core is not reachable" }, 503);
		}
		return json({ jobs });
	}
	if (url.pathname === "/heartbeat/jobs" && method === "POST") {
		const job = {
			...body,
			created_at: new Date().toISOString(),
			history: [],
			id: `routine-proof-${jobs.length + 1}`,
			last_outcome: null,
			last_run_at: null,
			updated_at: new Date().toISOString(),
		};
		jobs = [...jobs, job];
		return json({ job, success: true });
	}
	const id = decodeURIComponent(url.pathname.split("/")[3] ?? "");
	const current = jobs.find((job) => job.id === id);
	if (url.pathname.endsWith("/run") && method === "POST") {
		return json({ run_id: "agentrun_manual", success: true });
	}
	if (current && method === "PUT") {
		const updated = { ...current, ...body, updated_at: new Date().toISOString() };
		jobs = jobs.map((job) => (job.id === id ? updated : job));
		return json({ job: updated, success: true });
	}
	if (current && method === "DELETE") {
		jobs = jobs.filter((job) => job.id !== id);
		return json({ success: true });
	}
	return json({});
};

const tabs = createTabsProofContext({
	openTab: (path: string) => {
		openedTabs.push(path);
		return "routines-proof-tab";
	},
});

function ProofPage() {
	return (
		<TabsContext.Provider value={tabs}>
			<main className="h-screen bg-background text-foreground">
				{params.get("view") === "agent" ? (
					<div className="mx-auto max-w-3xl px-6 py-6">
						<AgentRoutinesPanel agentId="agent-research" />
					</div>
				) : (
					<RoutinesPage />
				)}
			</main>
		</TabsContext.Provider>
	);
}

const root = document.getElementById("root");
if (!root) {
	throw new Error("Root element not found");
}
createRoot(root).render(
	<I18nProvider initialPackId={arabic ? "official/ar" : undefined}>
		<ProofPage />
	</I18nProvider>
);
