import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

// Choosing a browsed folder that Core refuses must tell the person why the
// project did not change. The picker's chrome is replaced; the browse hand-off,
// the store's rejection and the toast are what is under test.

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const { create } = await import("zustand");

const toasts: unknown[] = [];
const toast = {
	error: (payload: unknown) => {
		toasts.push(payload);
	},
};
mock.module("@ryu/ui/components/sileo.tsx", () => ({ toast }));
mock.module("@ryu/ui/components/sileo", () => ({ toast }));
const workspaceStore = create(() => ({
	activeProjectEnvironments: {},
	folder: null,
	projectEnvironments: {},
	projectNames: {},
	projects: [],
	regenerateWorktreeBranch: () => undefined,
	selectProjectEnvironment: () => undefined,
	setFolder: () => Promise.reject(new Error("Directory denied")),
	setWorktreeBranch: () => undefined,
	setWorktreeMode: () => undefined,
	worktreeBranch: "",
	worktreeMode: false,
}));
mock.module("@/src/store/useWorkspaceStore.ts", () => ({
	useWorkspaceStore: workspaceStore,
}));
mock.module("@/src/contexts/app-surface-context.tsx", () => ({
	useAppSurface: () => ({ canUseNativeShell: false }),
}));
mock.module("@/src/hooks/useGitStatus.ts", () => ({
	invalidateGitStatus: () => undefined,
	useGitStatus: () => ({ status: { is_repo: false } }),
	useWorktreeDiff: () => ({ files: [] }),
	useWorktreeStatus: () => ({
		active: false,
		branch: null,
		has_changes: false,
		path: null,
	}),
}));
mock.module("./NodeFolderBrowser.tsx", () => ({
	NodeFolderBrowser: ({ onSelect }: { onSelect: (path: string) => void }) => (
		<button
			data-testid="pick-browsed"
			onClick={() => onSelect("/srv/denied-project")}
			type="button"
		>
			Pick
		</button>
	),
}));
mock.module("./ProjectPicker.tsx", () => ({
	CloneFolderDialog: () => null,
	CreateFolderDialog: () => null,
	ProjectCommandDialog: () => null,
}));
mock.module("./WorkspacePicker-branch-list.tsx", () => ({
	BranchList: () => null,
	CreateBranchDialog: () => null,
}));
mock.module("./WorkspacePicker-controls.tsx", () => ({
	DiffStat: () => null,
	EnvironmentList: () => null,
	PickerCommandDialog: () => null,
	PickerRow: () => null,
	PickerTrigger: () => null,
	ReadonlyPickerRow: () => null,
}));
mock.module("./WorkspacePicker-environment-action.ts", () => ({
	useRunEnvironmentAction: () => () => undefined,
}));
mock.module("./WorkspacePicker-run-mode.tsx", () => ({
	RunModeContent: () => null,
}));

const { createRoot } = await import("react-dom/client");
const { WorkspacePicker } = await import("./WorkspacePicker.tsx");

let root: Root | null = null;

afterEach(async () => {
	await act(async () => root?.unmount());
	root = null;
	document.body.replaceChildren();
	toasts.length = 0;
});

test("a refused browsed folder is reported instead of silently kept", async () => {
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<WorkspacePicker target={{ token: null, url: "http://node.test" }} />
		)
	);
	await act(async () => {
		container
			.querySelector<HTMLButtonElement>('[data-testid="pick-browsed"]')
			?.click();
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
	});
	expect(toasts).toEqual([
		{
			title: "Couldn't switch to denied-project",
			description: "Directory denied",
		},
	]);
});
