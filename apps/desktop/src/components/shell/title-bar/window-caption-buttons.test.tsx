import { afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register({ url: "http://localhost/" });
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { createRoot } = await import("react-dom/client");
const { AppSurfaceProvider } = await import(
	"@/src/contexts/app-surface-context.tsx"
);
const { DesktopWindowCaptionButtons, WindowCaptionButtons } = await import(
	"./window-caption-buttons.tsx"
);

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let invoked: string[] = [];

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	invoked = [];
});

afterEach(() => {
	act(() => root?.unmount());
	container?.remove();
	root = null;
	container = null;
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
	Reflect.deleteProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__");
});

/** The IPC bridge Tauri injects without `withGlobalTauri` (no `__TAURI__`). */
function installBridge({ maximized }: { maximized: boolean }) {
	Reflect.set(window, "__TAURI_INTERNALS__", {
		invoke: async (command: string) => {
			invoked.push(command);
			if (command === "plugin:window|is_maximized") {
				return maximized;
			}
			return command === "plugin:event|listen" ? 1 : null;
		},
		metadata: {
			currentWebview: { label: "main", windowLabel: "main" },
			currentWindow: { label: "main" },
		},
		transformCallback: () => 1,
	});
	Reflect.set(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", {
		unregisterListener: () => undefined,
	});
}

function buttons(): HTMLButtonElement[] {
	return [...(container?.querySelectorAll("button") ?? [])];
}

async function settle() {
	for (let pass = 0; pass < 5; pass += 1) {
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
	}
}

test("draws minimize, maximize and close in physical order", () => {
	const calls: string[] = [];
	act(() =>
		root?.render(
			<WindowCaptionButtons
				maximized={false}
				onClose={() => calls.push("close")}
				onMinimize={() => calls.push("minimize")}
				onToggleMaximize={() => calls.push("maximize")}
			/>
		)
	);
	expect(buttons().map((button) => button.getAttribute("aria-label"))).toEqual([
		"Minimize",
		"Maximize",
		"Close",
	]);
	for (const button of buttons()) {
		act(() => button.click());
	}
	expect(calls).toEqual(["minimize", "maximize", "close"]);
	const group = container?.querySelector("[data-window-caption-buttons]");
	expect(group?.getAttribute("dir")).toBe("ltr");
	// Windows 11 metrics: 46px per button, and close turns red on hover.
	expect(buttons()[0]?.className).toContain("w-[46px]");
	expect(buttons()[2]?.className).toContain("hover:bg-destructive");
	expect(buttons()[2]?.className).toContain("hover:text-white");
});

test("offers Restore while the window is maximized", () => {
	act(() =>
		root?.render(
			<WindowCaptionButtons
				maximized
				onClose={() => undefined}
				onMinimize={() => undefined}
				onToggleMaximize={() => undefined}
			/>
		)
	);
	expect(buttons()[1]?.getAttribute("aria-label")).toBe("Restore");
});

test("the desktop window gets working buttons without the global Tauri API", async () => {
	expect(Reflect.get(window, "__TAURI__")).toBeUndefined();
	installBridge({ maximized: true });
	act(() =>
		root?.render(
			<AppSurfaceProvider surface="desktop">
				<DesktopWindowCaptionButtons />
			</AppSurfaceProvider>
		)
	);
	await settle();
	expect(buttons()).toHaveLength(3);
	expect(buttons()[1]?.getAttribute("aria-label")).toBe("Restore");
	for (const button of buttons()) {
		act(() => button.click());
	}
	await settle();
	expect(invoked).toContain("plugin:window|minimize");
	expect(invoked).toContain("plugin:window|toggle_maximize");
	expect(invoked).toContain("plugin:window|close");
});

test("browser surfaces have no window to control", async () => {
	installBridge({ maximized: false });
	act(() =>
		root?.render(
			<AppSurfaceProvider surface="web">
				<DesktopWindowCaptionButtons />
			</AppSurfaceProvider>
		)
	);
	await settle();
	expect(buttons()).toHaveLength(0);
});
