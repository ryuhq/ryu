import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// The toasts are what the person sees; record them instead of rendering.
const errors: { description?: string; title: string }[] = [];
mock.module("sileo", () => ({
	sileo: {
		error: (options: { description?: string; title: string }) => {
			errors.push({ description: options.description, title: options.title });
		},
		success: () => undefined,
	},
	Toaster: () => null,
}));

// The workspace store reads localStorage at import, so load it only after the
// DOM globals above exist.
const { useWorkspaceStore } = await import("@/src/store/useWorkspaceStore.ts");
const { SidebarProjectRail } = await import("./sidebar-project-rail.tsx");

test("a project the rail cannot switch to is reported, not dropped", async () => {
	useWorkspaceStore.setState({
		setFolder: async () => {
			throw new Error("That folder no longer exists");
		},
	});
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	await act(() => {
		root.render(
			<SidebarProjectRail
				projects={[
					{
						conversations: [],
						name: "website",
						path: "/w/site",
						sourceFolders: [],
					},
				]}
			/>
		);
	});
	const button = host.querySelector<HTMLButtonElement>(
		'button[aria-label="website"]'
	);
	if (!button) {
		throw new Error("The rail rendered no project button");
	}
	await act(async () => {
		button.click();
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(errors).toEqual([
		{
			title: "Couldn't switch to website",
			description: "That folder no longer exists",
		},
	]);
	await act(() => root.unmount());
	host.remove();
});
