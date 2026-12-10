import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const node = { url: "http://127.0.0.1:7980", token: "t", userJwt: null };
let preference: () => Promise<string | null> = () => Promise.resolve(null);
let agents: () => Promise<{ id: string; model?: string }[]> = () =>
	Promise.resolve([]);
const selection = { agent_id: "agent-1", model: "" };
const reported: { area?: string; error: unknown }[] = [];

mock.module("./useActiveNode.ts", () => ({ useActiveNode: () => node }));
mock.module("@/src/lib/api/preferences.ts", () => ({
	getLaneAgentSelection: () => Promise.resolve(selection),
	getPreference: () => preference(),
}));
mock.module("@/src/lib/api/agents.ts", () => ({
	fetchAgents: () => agents(),
}));
mock.module("@/src/lib/crash.ts", () => ({
	reportError: (error: unknown, context?: { tags?: { area?: string } }) => {
		reported.push({ area: context?.tags?.area, error });
		return null;
	},
}));

const { getEditorAiConfig, setEditorAiConfig } = await import(
	"@ryu/ui/lib/editor-ai.ts"
);
const { useRegisterEditorAi } = await import("./useRegisterEditorAi.ts");
let root = createRoot(document.createElement("div"));

function Host() {
	useRegisterEditorAi();
	return null;
}

async function mount() {
	await act(() => root.render(<Host />));
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

afterEach(async () => {
	await act(() => root.unmount());
	root = createRoot(document.createElement("div"));
	reported.length = 0;
	setEditorAiConfig({ enabled: false, model: "", baseUrl: null });
});

test("a failed preference read keeps the editor AI off and is reported", async () => {
	const failure = new Error("preferences unavailable");
	preference = () => Promise.reject(failure);
	agents = () => Promise.resolve([{ id: "agent-1", model: "default-model" }]);

	await mount();

	expect(getEditorAiConfig().enabled).toBe(false);
	expect(reported).toEqual([{ area: "editor-ai", error: failure }]);
});

test("a failed agent list is reported instead of reading as no model", async () => {
	const failure = new Error("agents unavailable");
	preference = () => Promise.resolve(null);
	agents = () => Promise.reject(failure);

	await mount();

	expect(getEditorAiConfig().enabled).toBe(false);
	expect(reported).toEqual([{ area: "editor-ai", error: failure }]);
});

test("an absent preference still inherits the default agent", async () => {
	preference = () => Promise.resolve(null);
	agents = () => Promise.resolve([{ id: "agent-1", model: "default-model" }]);

	await mount();

	expect(getEditorAiConfig()).toMatchObject({
		enabled: true,
		model: "default-model",
	});
	expect(reported).toEqual([]);
});
