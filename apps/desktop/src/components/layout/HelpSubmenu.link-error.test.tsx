// Help links hand off to the browser or mail app. When the desktop shell cannot
// open one, the person sees a toast instead of a menu item that does nothing.
import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// Flatten the menu primitives; each item becomes a button that runs the
// submenu's own click handler.
function Pass({ children }: { children?: ReactNode }) {
	return <div>{children}</div>;
}
mock.module("@ryu/ui/components/dropdown-menu.tsx", () => ({
	DropdownMenuGroup: Pass,
	DropdownMenuItem: ({
		children,
		onClick,
	}: {
		children?: ReactNode;
		onClick?: () => void;
	}) => (
		<button onClick={onClick} type="button">
			{children}
		</button>
	),
	DropdownMenuLabel: Pass,
	DropdownMenuSeparator: () => null,
	DropdownMenuSub: Pass,
	DropdownMenuSubContent: Pass,
	DropdownMenuSubTrigger: Pass,
}));
// The label animator needs layout and the Web Animations API, which happy-dom
// lacks; a passthrough keeps the item title on screen.
mock.module("./overflow-tooltip.tsx", () => ({
	OverflowTooltip: ({ text }: { text: string }) => <span>{text}</span>,
}));

const { HelpSubmenu } = await import("./HelpSubmenu.tsx");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");

const realFetch = globalThis.fetch;
let root: Root | undefined;
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	sileo.clear();
	globalThis.fetch = realFetch;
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

async function clickRefused(label: string) {
	globalThis.fetch = (async () =>
		Response.json({
			items: [
				{
					date: "2026-11-30",
					id: "changelog-1.4.0",
					kind: "changelog",
					slug: "v1.4.0",
					title: "Release 1.4.0",
					type: "feature",
					version: "1.4.0",
				},
			],
		})) as unknown as typeof fetch;
	const client = new QueryClient({ defaultOptions: { queries: { retry: 0 } } });
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () =>
		root?.render(
			<QueryClientProvider client={client}>
				<Toaster />
				<HelpSubmenu />
			</QueryClientProvider>
		)
	);
	const item = () =>
		[...document.querySelectorAll("button")].find((button) =>
			button.textContent?.includes(label)
		);
	await until(() => item() !== undefined);
	// The shell is present but refuses the hand-off.
	Reflect.set(window, "__TAURI_INTERNALS__", {
		invoke: () => Promise.reject(new Error("No default browser")),
		transformCallback: () => 0,
	});
	await act(async () => item()?.click());
	await until(() =>
		(document.body.textContent ?? "").includes("Couldn't open the link")
	);
	expect(document.body.textContent).toContain("No default browser");
	client.clear();
}

test("a documentation link the shell cannot open is reported in a toast", async () => {
	await clickRefused("Documentation");
});

test("a What's new entry the shell cannot open is reported in a toast", async () => {
	await clickRefused("Release 1.4.0");
});
