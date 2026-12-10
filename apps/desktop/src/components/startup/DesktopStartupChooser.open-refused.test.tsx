import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// "Add account" on the startup chooser starts a device sign-in and hands its
// approval page to the native shell. When the shell refuses (no default
// browser), the person must learn the page did not open instead of waiting
// for an approval they were never shown.
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register({ url: "http://localhost/" });
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
localStorage.setItem("ryu_startup_selection_mode", "always");

const REFUSAL = "open_external: no default browser";
const opened: string[] = [];
Reflect.set(window, "__TAURI_INTERNALS__", {
	invoke: (command: string, args: { url?: string } | undefined) => {
		if (command === "open_external" && args?.url) {
			opened.push(args.url);
			return Promise.reject(new Error(REFUSAL));
		}
		return Promise.resolve(null);
	},
	transformCallback: () => 0,
});

const authClient = await import("@/lib/auth-client.ts");
const account = {
	email: "chooser@example.test",
	image: null,
	name: "Chooser Tester",
	token: "chooser-token",
	userId: "user-chooser",
};
mock.module("@/lib/auth-client.ts", () => ({
	...authClient,
	getActiveUserId: () => account.userId,
	listAccounts: () => [account],
}));
const oauth = await import("@/lib/oauth.ts");
// The control plane's device flow answers with a code at once; the poll that
// would follow never settles in this test.
mock.module("@/lib/oauth.ts", () => ({
	...oauth,
	addAccountViaDeviceAuth: (
		backendUrl: string,
		handlers: { onCode?: (info: unknown) => void }
	) => {
		handlers.onCode?.({
			backendUrl,
			deviceCode: "device-code",
			expiresIn: 600,
			interval: 5,
			userCode: "ABCD-EFGH",
			verificationUri: "https://ryu.example.test/device",
			verificationUriComplete:
				"https://ryu.example.test/device?user_code=ABCD-EFGH",
		});
		return () => undefined;
	},
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { DesktopStartupChooser } = await import("./DesktopStartupChooser.tsx");

let root: ReturnType<typeof createRoot> | null = null;

function text(): string {
	return (document.body.textContent ?? "").replace(/\s+/g, " ");
}

async function until(predicate: () => boolean, label: string): Promise<void> {
	const deadline = Date.now() + 5000;
	while (!predicate()) {
		if (Date.now() >= deadline) {
			throw new Error(`${label} did not settle: ${text()}`);
		}
		await act(async () => {
			await Bun.sleep(5);
		});
	}
}

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	await act(async () => sileo.clear());
	document.body.replaceChildren();
});

afterAll(() => {
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
	localStorage.removeItem("ryu_startup_selection_mode");
});

test("a refused approval page open shows an error toast with the shell's reason", async () => {
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				<DesktopStartupChooser />
				<Toaster position="bottom-right" />
			</>
		)
	);
	const add = [...document.querySelectorAll("button")].find((candidate) =>
		candidate.textContent?.includes("Add account")
	);
	if (!add) {
		throw new Error(`Missing Add account tile: ${text()}`);
	}
	expect(text()).not.toContain("Couldn't open the link");

	await act(async () => add.click());
	await until(
		() => text().includes("Couldn't open the link"),
		"approval page open failure toast"
	);
	expect(text()).toContain(REFUSAL);
	expect(opened).toHaveLength(1);
	expect(opened[0]).toContain("user_code=ABCD-EFGH");
});
