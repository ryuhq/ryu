import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { registerDomWithNativeNetworking } from "../components/settings/unswept-b.test-support.ts";

// The agent editor's skill and Space pickers fall back to an empty list when
// Core cannot list them. That empty list reads as "none installed", so the
// failed read must be reported instead of vanishing.
registerDomWithNativeNetworking();

const reported: { area?: string; error: unknown }[] = [];
mock.module("@/src/lib/crash.ts", () => ({
	reportError: (error: unknown, context?: { tags?: { area?: string } }) => {
		reported.push({ area: context?.tags?.area, error });
		return null;
	},
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useAgentEditLoaders } = await import("./AgentEditPage-loaders.ts");

type LoaderContext = Parameters<typeof useAgentEditLoaders>[0];

const realFetch = globalThis.fetch;
let root: ReturnType<typeof createRoot> | null = null;
let skills: unknown[] | null = null;
let spaces: unknown[] | null = null;

function loaderContext(): LoaderContext {
	const noop = () => undefined;
	const context = {
		activeRecordScope: { current: "new" },
		agentId: null,
		availableSkills: [],
		availableTools: [],
		capabilitiesHydratedRef: { current: false },
		editorMounted: { current: true },
		effectiveAgentId: null,
		existing: null,
		isNew: true,
		loadedRecordScope: { current: null },
		posturePendingScope: { current: null },
		postureEndpoint: null,
		postureLoadedScope: { current: null },
		recordReadGeneration: { current: 0 },
		recordScope: "new",
		reload: async () => undefined,
		setAgentToolsData: noop,
		setAvailableSkills: (next: unknown[]) => {
			skills = next;
		},
		setAvailableSpaces: (next: unknown[]) => {
			spaces = next;
		},
		setAvailableTools: noop,
		setExisting: noop,
		setFormError: noop,
		setHydrated: noop,
		setLifecycleStatus: noop,
		setPostureError: noop,
		setPostureSaving: noop,
		setRecordLoading: noop,
		setSafetyProfile: noop,
		setScheduleEnabled: noop,
		setSelectedSkills: noop,
		setSelectedTools: noop,
		setSkillsLoading: noop,
		setToolsLoading: noop,
		skillsLoading: false,
		target: { token: "node-token", url: "http://127.0.0.1:7980" },
		toolsLoading: false,
	};
	return context as unknown as LoaderContext;
}

const context = loaderContext();

function Loaders() {
	useAgentEditLoaders(context);
	return null;
}

async function settle(check: () => boolean): Promise<void> {
	for (let attempt = 0; attempt < 50 && !check(); attempt += 1) {
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 10));
		});
	}
}

beforeEach(() => {
	globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.pathname === "/api/mcp/tools") {
			return Response.json({ tools: [] });
		}
		return Response.json({ error: "Core is restarting" }, { status: 500 });
	}) as typeof fetch;
	window.fetch = globalThis.fetch;
});

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	globalThis.fetch = realFetch;
	window.fetch = realFetch;
	reported.length = 0;
	skills = null;
	spaces = null;
});

test("failed skill and Space reads are reported, not shown as an empty catalog only", async () => {
	root = createRoot(document.createElement("div"));
	await act(async () => root?.render(<Loaders />));
	await settle(() => skills !== null && spaces !== null);

	expect(skills).toEqual([]);
	expect(spaces).toEqual([]);
	expect(reported.map((entry) => entry.area).sort()).toEqual([
		"agent-editor-skills",
		"agent-editor-spaces",
	]);
	for (const entry of reported) {
		expect(entry.error).toBeInstanceOf(Error);
	}
});
