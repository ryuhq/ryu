// The Island menu item shows or hides the companion through the desktop shell.
// When the shell refuses the toggle, the person sees a toast instead of a menu
// item that does nothing.
import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// Flatten the menu item to a plain button; the click handler under test is the
// component's own.
mock.module("@ryu/ui/components/dropdown-menu.tsx", () => ({
	DropdownMenuItem: ({
		children,
		disabled,
		onClick,
	}: {
		children?: ReactNode;
		disabled?: boolean;
		onClick?: () => void;
	}) => (
		<button disabled={disabled} onClick={onClick} type="button">
			{children}
		</button>
	),
}));

const { IslandVisibilityMenuItem } = await import(
	"./IslandVisibilityMenuItem.tsx"
);
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");

let root: Root | undefined;
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	sileo.clear();
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});

async function until(check: () => boolean) {
	for (let i = 0; i < 250; i++) {
		if (check()) {
			return;
		}
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 8));
		});
	}
	throw new Error("Timed out waiting for the condition");
}

test("a toggle the shell refuses is reported in a toast", async () => {
	// The companion is visible, but the shell refuses to change it.
	Reflect.set(window, "__TAURI_INTERNALS__", {
		invoke: (command: string) =>
			command === "get_island_visibility"
				? Promise.resolve(true)
				: Promise.reject(new Error("Island is not responding")),
		transformCallback: () => 0,
	});
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () =>
		root?.render(
			<>
				<Toaster />
				<IslandVisibilityMenuItem />
			</>
		)
	);
	const item = () =>
		[...document.querySelectorAll("button")].find(
			(button) => button.textContent?.trim() === "Hide Island"
		);
	await until(() => item() !== undefined);
	await act(async () => item()?.click());
	await until(() =>
		(document.body.textContent ?? "").includes("Couldn't show or hide Island")
	);
	expect(document.body.textContent).toContain("Island is not responding");
});
