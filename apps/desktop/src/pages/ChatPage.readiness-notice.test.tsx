import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ComponentProps, ReactNode } from "react";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const openedTabs: string[] = [];
const openedSettings: string[] = [];

mock.module("@/src/contexts/TabsContext.tsx", () => ({
	useTabSelector: <T,>(
		select: (state: { openTab: (path: string) => void }) => T
	) => select({ openTab: (path: string) => openedTabs.push(path) }),
}));
const realSettings = await import("@/src/store/useSettingsDialog.ts");
mock.module("@/src/store/useSettingsDialog.ts", () => ({
	...realSettings,
	useSettingsDialog: <T,>(
		select: (state: { openSettings: (tab: string) => void }) => T
	) => select({ openSettings: (tab: string) => openedSettings.push(tab) }),
}));
mock.module("@ryu/ui/components/button.tsx", () => ({
	Button: ({
		children,
		size: _size,
		variant: _variant,
		...rest
	}: ComponentProps<"button"> & { size?: string; variant?: string }) => (
		<button {...rest} type="button">
			{children}
		</button>
	),
}));
mock.module("@ryu/ui/components/progress.tsx", () => ({
	Progress: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { FirstChatReadinessNotice } = await import(
	"./ChatPage.readiness-notice.tsx"
);
type Readiness = Parameters<
	typeof FirstChatReadinessNotice
>[0]["view"]["readiness"];

let retries = 0;

async function render(
	readiness: Readiness,
	heldTexts: { id: string; text: string }[] = []
): Promise<HTMLElement> {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => {
		root.render(
			<FirstChatReadinessNotice
				heldTexts={heldTexts}
				view={{
					readiness,
					resume: async () => undefined,
					retry: async () => {
						retries += 1;
					},
				}}
			/>
		);
	});
	return container;
}

afterEach(() => {
	document.body.innerHTML = "";
	openedTabs.length = 0;
	openedSettings.length = 0;
	retries = 0;
});

test("a ready first chat shows no notice", async () => {
	const container = await render({ state: "ready" });
	expect(container.textContent).toBe("");
});

test("a failed runtime names the cause in plain words, never the raw code", async () => {
	const container = await render({
		cause: "write_failed",
		state: "runtime_failed",
	});
	const text = container.textContent ?? "";
	expect(text).toContain("Ryu could not set up its agent runtime.");
	expect(text).toContain(
		"Ryu could not save its runtime to disk. Check free space and retry."
	);
	expect(text).not.toContain("write_failed");
});

test("a failed model download offers Retry, a cloud model and another agent, and names the held message", async () => {
	const container = await render(
		{ downloadId: "task-1", state: "download_failed" },
		[{ id: "held-1", text: "hello there" }]
	);
	const text = container.textContent ?? "";
	expect(text).toContain("The model download failed.");
	expect(text).toContain(
		"Your message is saved and sends as soon as Ryu is ready."
	);
	expect(text).toContain("hello there");
	const buttons = [...container.querySelectorAll("button")];
	const byText = (label: string) =>
		buttons.find((button) => button.textContent === label);
	await act(async () => {
		byText("Retry")?.click();
		byText("Sign in for a cloud model")?.click();
		byText("Choose another agent")?.click();
	});
	expect(retries).toBe(1);
	expect(openedSettings).toEqual(["account"]);
	expect(openedTabs).toEqual(["/agents"]);
});

test("a download with a known size shows how much has arrived", async () => {
	const container = await render({
		progress: {
			percent: 50,
			receivedBytes: 1024 * 1024,
			secondsLeft: null,
			totalBytes: 2 * 1024 * 1024,
		},
		state: "model_downloading",
	});
	const text = container.textContent ?? "";
	expect(text).toContain("Downloading the local model.");
	expect(text).toContain(" of ");
});
