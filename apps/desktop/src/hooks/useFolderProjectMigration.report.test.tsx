import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const node = { url: "http://node.test", token: null, userJwt: null };
const workspaceState = {
	projects: [{ id: "ws-1", folders: ["/work/app"] }],
	projectNames: {},
	projectIcons: {},
	removedProjects: [],
};
const mainThreadFailure = new Error("POST main-thread failed");
const rekeyFailure = new Error("POST rekey-project failed");
const reported: { error: unknown; step?: string; area?: string }[] = [];

mock.module("@/src/store/useNodeStore.ts", () => {
	const state = { getActiveNode: () => node };
	const useNodeStore = (selector: (s: typeof state) => unknown) =>
		selector(state);
	useNodeStore.getState = () => state;
	return { useNodeStore };
});
mock.module("@/src/store/useWorkspaceStore.ts", () => ({
	useWorkspaceStore: (selector: (s: typeof workspaceState) => unknown) =>
		selector(workspaceState),
}));
mock.module("@/src/contexts/ChatHistoryContext.tsx", () => ({
	useOptionalChatHistoryContext: () => null,
}));
mock.module("@/src/lib/api/hierarchy.ts", () => ({
	createProject: () => Promise.resolve({ id: "project-1" }),
	ensureProjectMainThread: () => Promise.reject(mainThreadFailure),
	fetchProjects: () => Promise.resolve([]),
	rekeyProjectMemory: () => Promise.reject(rekeyFailure),
	setThreadProject: () => Promise.resolve(),
}));
mock.module("@/src/lib/crash.ts", () => ({
	reportError: (
		error: unknown,
		context?: { tags?: { area?: string; step?: string } }
	) => {
		reported.push({
			area: context?.tags?.area,
			error,
			step: context?.tags?.step,
		});
		return null;
	},
}));

const { useFolderProjectMigration } = await import(
	"./useFolderProjectMigration.ts"
);
let root = createRoot(document.createElement("div"));

function Runner() {
	useFolderProjectMigration();
	return null;
}

afterEach(async () => {
	await act(() => root.unmount());
	root = createRoot(document.createElement("div"));
	reported.length = 0;
	localStorage.clear();
});

test("one-shot migration steps that fail are reported, and the project stays mapped", async () => {
	await act(() => root.render(<Runner />));
	for (let i = 0; i < 5; i += 1) {
		await act(async () => {
			await Promise.resolve();
		});
	}

	expect(reported).toEqual([
		{
			area: "folder-project-migration",
			error: mainThreadFailure,
			step: "main-thread",
		},
		{
			area: "folder-project-migration",
			error: rekeyFailure,
			step: "memory-rekey",
		},
	]);
	expect(
		localStorage.getItem("ryu:folder-project-map:v1:http://node.test")
	).toBe(JSON.stringify({ "ws-1": "project-1" }));
});
