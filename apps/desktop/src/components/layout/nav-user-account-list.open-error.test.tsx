// Adding an account opens the device sign-in page in the browser. When the
// desktop shell cannot open it, the person sees a toast saying so instead of
// waiting on a browser page that never appeared.
import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type MouseEvent, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { DeviceAuthInfo } from "@/lib/oauth.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// Real modules are loaded before any is mocked: a factory that imports its own
// path would wait on itself.
const realDropdown = await import("@ryu/ui/components/dropdown-menu.tsx");
const realOauth = await import("@/lib/oauth.ts");

// Flatten the menu primitives; each item becomes a button that runs the
// account list's own click handler.
function Pass({ children }: { children?: ReactNode }) {
	return <div>{children}</div>;
}
mock.module("@ryu/ui/components/dropdown-menu.tsx", () => ({
	...realDropdown,
	DropdownMenuGroup: Pass,
	DropdownMenuItem: ({
		children,
		onClick,
	}: {
		children?: ReactNode;
		onClick?: (event: MouseEvent) => void;
	}) => (
		<button onClick={onClick} type="button">
			{children}
		</button>
	),
	DropdownMenuSeparator: () => null,
	DropdownMenuSub: Pass,
	DropdownMenuSubContent: Pass,
	DropdownMenuSubTrigger: Pass,
}));
// The device flow hands back its code at once; the hand-off to the browser is
// the account list's own.
mock.module("@/lib/oauth.ts", () => ({
	...realOauth,
	addAccountViaDeviceAuth: (
		backendUrl: string,
		handlers: { onCode?: (info: DeviceAuthInfo) => void }
	) => {
		handlers.onCode?.({
			backendUrl,
			deviceCode: "device-code",
			expiresIn: 600,
			interval: 5,
			userCode: "ABCD-EFGH",
			verificationUri: "https://ryu.example.test/device",
			verificationUriComplete: "https://ryu.example.test/device?code=ABCD",
		});
		return () => undefined;
	},
}));

const { AccountList } = await import("./nav-user-account-list.tsx");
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

test("a sign-in page the shell cannot open is reported in a toast", async () => {
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () =>
		root?.render(
			<>
				<Toaster />
				<AccountList activeUser={null} onSignOutAll={() => undefined} />
			</>
		)
	);
	const addAccount = () =>
		[...document.querySelectorAll("button")].find(
			(button) => button.textContent?.trim() === "Add account"
		);
	await until(() => addAccount() !== undefined);
	// The shell is present but refuses the hand-off.
	Reflect.set(window, "__TAURI_INTERNALS__", {
		invoke: () => Promise.reject(new Error("No default browser")),
		transformCallback: () => 0,
	});
	await act(async () => addAccount()?.click());
	await until(() =>
		(document.body.textContent ?? "").includes("Could not open the browser")
	);
	expect(document.body.textContent).toContain("No default browser");
});
