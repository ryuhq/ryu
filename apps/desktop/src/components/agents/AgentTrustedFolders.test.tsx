// The Folders section of the Permissions tab is read only: it lists the
// folders trusted on the agent's computer and opens the place where one is
// removed. These pin the list, the three states, the fresh read after a
// change, and that the component has no write path of its own.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

type Listener = (key: string, value: string) => void;

const listeners = new Set<Listener>();
const reads: string[] = [];
let answer: () => Promise<string[]> = () => Promise.resolve([]);

const realPreferences = await import("@/src/lib/api/preferences.ts");
mock.module("@/src/lib/api/preferences.ts", () => ({
	...realPreferences,
	getTrustedWorkspaces: (target: { url: string }) => {
		reads.push(target.url);
		return answer();
	},
	subscribePreferenceChanges: (listener: Listener) => {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	},
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useProductModeStore } = await import("@/src/lib/product-mode.ts");
const { useGatewayDialog } = await import("@/src/store/useGatewayDialog.ts");
const { AgentTrustedFolders } = await import("./AgentTrustedFolders.tsx");

const TARGET = { token: null, url: "http://node.fixture:7980", userJwt: null };

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

async function mount() {
	await act(async () => root.render(<AgentTrustedFolders target={TARGET} />));
}

function text(): string {
	return container.textContent ?? "";
}

beforeEach(() => {
	listeners.clear();
	reads.length = 0;
	answer = () => Promise.resolve([]);
	useGatewayDialog.setState({ open: false, section: "overview" });
	useProductModeStore.setState({
		consoleAccess: true,
		requestedMode: "console",
	});
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

describe("the trusted folders of the Permissions tab", () => {
	test("lists the folders the computer trusts, with nothing to remove them", async () => {
		answer = () => Promise.resolve(["C:\\code\\storefront", "D:\\work\\docs"]);
		await mount();
		expect(reads).toEqual([TARGET.url]);
		expect(text()).toContain("C:\\code\\storefront");
		expect(text()).toContain("D:\\work\\docs");
		expect(container.querySelectorAll("button").length).toBe(1);
		expect(text()).not.toContain("No trusted folders yet.");
	});

	test("says so when no folder is trusted", async () => {
		await mount();
		expect(text()).toContain("No trusted folders yet.");
	});

	test("says so when the list cannot be read", async () => {
		answer = () => Promise.reject(new Error("offline"));
		await mount();
		expect(text()).toContain("Could not load the trusted folders.");
		expect(text()).not.toContain("No trusted folders yet.");
	});

	test("its one button opens the place where a folder is removed", async () => {
		await mount();
		const button = container.querySelector("button");
		expect(button?.textContent).toBe(
			"Remove a trusted folder in Safety filters"
		);
		await act(async () => button?.click());
		expect(useGatewayDialog.getState().open).toBe(true);
		expect(useGatewayDialog.getState().section).toBe("guardrails");
	});

	test("outside the Console, where that dialog does not exist, it says where to go", async () => {
		useProductModeStore.setState({ requestedMode: "bot" });
		answer = () => Promise.resolve(["C:\\code\\storefront"]);
		await mount();
		expect(text()).toContain("C:\\code\\storefront");
		expect(container.querySelector("button")).toBeNull();
		expect(text()).toContain(
			"To remove a trusted folder, open the Console and go to Safety filters."
		);
	});

	test("reads the list again when a folder is trusted or removed elsewhere", async () => {
		answer = () => Promise.resolve(["C:\\code\\storefront"]);
		await mount();
		expect(text()).toContain("C:\\code\\storefront");

		answer = () => Promise.resolve([]);
		await act(async () => {
			for (const listener of listeners) {
				listener(realPreferences.TRUSTED_WORKSPACES_PREF_KEY, "[]");
			}
		});
		expect(reads.length).toBe(2);
		expect(text()).not.toContain("C:\\code\\storefront");
		expect(text()).toContain("No trusted folders yet.");

		// A change of another preference is not a reason to read again.
		await act(async () => {
			for (const listener of listeners) {
				listener("theme", "dark");
			}
		});
		expect(reads.length).toBe(2);
	});

	test("stops listening when it unmounts", async () => {
		await mount();
		expect(listeners.size).toBe(1);
		await act(async () => root.render(null));
		expect(listeners.size).toBe(0);
	});

	test("has no write path: it imports no function that changes the list", () => {
		const source = readFileSync(
			fileURLToPath(new URL("./AgentTrustedFolders.tsx", import.meta.url)),
			"utf8"
		);
		for (const writer of [
			"trustWorkspaces",
			"untrustWorkspace",
			"setTrustedWorkspaces",
			"setPreference",
		]) {
			expect(source.includes(writer)).toBe(false);
		}
	});
});
