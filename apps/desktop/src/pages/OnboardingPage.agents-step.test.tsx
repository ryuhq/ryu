import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const LOCAL_NODE = {
	name: "local",
	token: null,
	url: "http://127.0.0.1:7980",
	userJwt: null,
};

// Skip the real local bring-up: no Core, no Tauri, no catalog call.
const realLocalStack = await import("./OnboardingPage.local-stack.ts");
mock.module("./OnboardingPage.local-stack.ts", () => ({
	...realLocalStack,
	refreshLocalNode: () => Promise.resolve(LOCAL_NODE),
	waitForLocalStack: () => Promise.resolve(),
}));
// What detection answers in each test: true when the catalog was read.
let catalogAnswered = true;
let detections = 0;
const realAgents = await import("./OnboardingPage.agents.tsx");
mock.module("./OnboardingPage.agents.tsx", () => ({
	...realAgents,
	detectOnboardingAgents: () => {
		detections += 1;
		return Promise.resolve(catalogAnswered);
	},
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { I18nProvider } = await import("@ryu/i18n/react");
const { registerLiteralCatalogLoader } = await import("@ryu/i18n/core");
const { STAGE_AGENTS } = await import("./OnboardingPage.local-stack.ts");
const { useOnboardingAgentsStep } = await import(
	"./OnboardingPage.agents-step.ts"
);

const LOOKING_JA = "システム上のエージェントを探しています…";
// Stub Arabic copy: the shipped catalog may not carry this key yet.
const CATALOGS: Record<string, Record<string, string>> = {
	ar: { "Looking for agents on your system…": "جارٍ البحث عن وكلاء على نظامك…" },
	ja: { "Looking for agents on your system…": LOOKING_JA },
};

const noop = () => undefined;

type AgentsStep = ReturnType<typeof useOnboardingAgentsStep>;

interface Run {
	nodeDefaultsOpened: number;
	nodes: unknown[];
	phases: string[];
	statuses: [string | null, number | null | undefined][];
	step: AgentsStep | null;
}

function Harness({ run }: { run: Run }) {
	run.step = useOnboardingAgentsStep({
		cancelledRef: { current: false },
		featureIndex: 0,
		goToMic: noop,
		goToNodeDefaults: () => {
			run.nodeDefaultsOpened += 1;
		},
		localReport: {
			done: noop,
			status: (line: string | null, percent?: number | null) => {
				run.statuses.push([line, percent]);
			},
		},
		setAgentsNode: (node: unknown) => {
			run.nodes.push(node);
		},
		setFeatureIndex: noop,
		setPhase: (phase: unknown) => {
			run.phases.push(String(phase));
		},
	} as unknown as Parameters<typeof useOnboardingAgentsStep>[0]);
	return null;
}

async function runLocalSetup(locale: string): Promise<Run> {
	registerLiteralCatalogLoader((requested) => {
		const base = requested.split("-")[0] ?? requested;
		return CATALOGS[base] ?? {};
	});
	const run: Run = {
		nodeDefaultsOpened: 0,
		nodes: [],
		phases: [],
		statuses: [],
		step: null,
	};
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => {
		root.render(
			<I18nProvider initialLocale={locale} initialPackId={null}>
				<Harness run={run} />
			</I18nProvider>
		);
	});
	// Let the stub catalog load before the status line is produced.
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 50));
	});
	await act(async () => {
		await run.step?.beginLocalSetup();
	});
	await act(async () => root.unmount());
	container.remove();
	return run;
}

afterEach(() => {
	registerLiteralCatalogLoader(null);
	document.body.innerHTML = "";
	catalogAnswered = true;
	detections = 0;
});

test("the agent detection status line is localized", async () => {
	const { statuses } = await runLocalSetup("ja");
	expect(statuses[0]).toEqual([LOOKING_JA, STAGE_AGENTS]);
	// Detection finished: the bar is handed back.
	expect(statuses.at(-1)?.[0]).toBeNull();
});

test("an RTL reader gets the Arabic status line", async () => {
	const { statuses } = await runLocalSetup("ar");
	expect(statuses[0]?.[0]).toBe("جارٍ البحث عن وكلاء على نظامك…");
});

test("detection runs once and hands off to the migrate step, never to an agent picker", async () => {
	const run = await runLocalSetup("ja");
	expect(detections).toBe(1);
	expect(run.phases).toEqual(["installing", "migrate"]);
	// The steps after detection talk to the node it ran against.
	expect(run.nodes).toEqual([LOCAL_NODE]);
	// The node defaults open after the first project, not from detection.
	expect(run.nodeDefaultsOpened).toBe(0);
});

test("a failed catalog read changes nothing: same steps, no notice", async () => {
	catalogAnswered = false;
	const run = await runLocalSetup("ja");
	expect(detections).toBe(1);
	expect(run.phases).toEqual(["installing", "migrate"]);
	expect(run.statuses.map(([line]) => line)).toEqual([LOOKING_JA, null]);
});

test("the hook offers no picker handler and opens the node defaults without ids", async () => {
	const run = await runLocalSetup("ja");
	const step = run.step;
	expect(step).not.toBeNull();
	expect(Object.keys(step ?? {}).sort()).toEqual([
		"applyFeatureChoice",
		"beginLocalSetup",
		"continueAfterDetection",
		"continueToFirstProject",
		"continueToNodeDefaults",
	]);
	step?.continueToNodeDefaults();
	expect(run.nodeDefaultsOpened).toBe(1);
});
