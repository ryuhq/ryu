import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const TARGET = { token: null, url: "http://127.0.0.1:7980", userJwt: null };
const requested: string[] = [];
let engineState = "installed";

const realActiveNode = await import("@/src/hooks/useActiveNode.ts");
mock.module("@/src/hooks/useActiveNode.ts", () => ({
	...realActiveNode,
	useActiveTarget: () => TARGET,
}));
const realClient = await import("@/src/lib/api/client.ts");
mock.module("@/src/lib/api/client.ts", () => ({
	...realClient,
	request: async (_target: unknown, path: string) => {
		requested.push(path);
		return path === "/api/setup/status/llamacpp"
			? { status: { state: engineState } }
			: { status: "ok" };
	},
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DEFAULT_AGENT_ID } = await import("@/src/lib/api/preferences.ts");
const { useFirstChatReadiness } = await import("./use-first-chat-readiness.ts");

type View = ReturnType<typeof useFirstChatReadiness>;

function Harness({
	agentId,
	enabled,
	onView,
}: {
	agentId: string;
	enabled: boolean;
	onView: (view: View) => void;
}) {
	onView(useFirstChatReadiness(agentId, enabled));
	return null;
}

async function readiness(agentId: string, enabled = true) {
	let view: View | null = null;
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => {
		root.render(
			<Harness
				agentId={agentId}
				enabled={enabled}
				onView={(next) => {
					view = next;
				}}
			/>
		);
	});
	// Let the first poll of Core settle.
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 20));
	});
	const state = (view as View | null)?.readiness.state;
	await act(async () => root.unmount());
	container.remove();
	return state;
}

afterEach(() => {
	requested.length = 0;
	engineState = "installed";
	document.body.innerHTML = "";
});

test("another agent never waits for the local stack and asks Core nothing", async () => {
	expect(await readiness("someone-else")).toBe("ready");
	expect(requested).toEqual([]);
});

test("a signed-in user (disabled) reads as ready and asks Core nothing", async () => {
	expect(await readiness(DEFAULT_AGENT_ID, false)).toBe("ready");
	expect(requested).toEqual([]);
});

test("the default agent waits while Core installs the local engine", async () => {
	engineState = "installing";
	expect(await readiness(DEFAULT_AGENT_ID)).toBe("engine_installing");
	expect(requested).toContain("/api/setup/status/llamacpp");
	expect(requested).toContain("/api/health");
});

test("the default agent is ready once Core reports the engine installed", async () => {
	expect(await readiness(DEFAULT_AGENT_ID)).toBe("ready");
	expect(requested).toContain("/api/setup/status/llamacpp");
});
