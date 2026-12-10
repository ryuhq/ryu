import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import {
	button,
	click,
	registerDomWithNativeNetworking,
	text,
	until,
} from "./unswept-b.test-support.ts";

// The Storage tab hands its folder and file pickers and the local Core restart
// to the native shell. When the shell refuses one of them, the click must end
// in an error toast carrying the shell's reason, not in nothing. The bridge
// below implements only the commands these cases cross; every network read is
// refused, so the tab shows its own load errors around the native sections.
registerDomWithNativeNetworking();
const refuseNetwork = Object.assign(
	() => Promise.reject(new Error("offline in this test")),
	{ preconnect: globalThis.fetch.preconnect }
);
globalThis.fetch = refuseNetwork;
window.fetch = refuseNetwork;

const DIALOG_REFUSAL = "dialog: no portal available";
const START_REFUSAL = "start_ryu_core: binary missing";
const BACKUP_PASSPHRASE = "correct horse battery";
const commands: string[] = [];
let nextHandler = 0;

Reflect.set(window, "__TAURI_INTERNALS__", {
	invoke: (command: string) => {
		commands.push(command);
		if (command === "plugin:event|listen") {
			nextHandler += 1;
			return Promise.resolve(nextHandler);
		}
		if (command === "plugin:event|unlisten") {
			return Promise.resolve(null);
		}
		if (command === "plugin:dialog|open" || command === "plugin:dialog|save") {
			return Promise.reject(new Error(DIALOG_REFUSAL));
		}
		if (command === "get_ryu_status") {
			return Promise.resolve("running");
		}
		if (command === "copy_data_folder_to_profile") {
			return Promise.resolve(null);
		}
		if (command === "start_ryu_core") {
			return Promise.reject(new Error(START_REFUSAL));
		}
		return Promise.reject(new Error(`Undeclared native command ${command}`));
	},
	transformCallback: () => 0,
});
Reflect.set(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", {
	unregisterListener: () => undefined,
});

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { AppSurfaceProvider } = await import(
	"@/src/contexts/app-surface-context.tsx"
);
const { queryClient } = await import("@/src/lib/query-client.ts");
const { StorageSettings } = await import("./StorageSettings.tsx");

let root: ReturnType<typeof createRoot> | null = null;

async function mount() {
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			createElement(
				AppSurfaceProvider,
				{ surface: "desktop" },
				createElement(StorageSettings),
				createElement(Toaster, { position: "bottom-right" })
			)
		)
	);
	await until(
		() => text().includes("Choose folder…"),
		"native Storage sections"
	);
}

async function typeInto(id: string, value: string) {
	const input = document.getElementById(id);
	if (!(input instanceof HTMLInputElement)) {
		throw new Error(`Missing Storage input ${id}`);
	}
	await act(async () => {
		Object.getOwnPropertyDescriptor(
			HTMLInputElement.prototype,
			"value"
		)?.set?.call(input, value);
		input.dispatchEvent(new InputEvent("input", { bubbles: true }));
		input.dispatchEvent(new Event("change", { bubbles: true }));
	});
}

beforeEach(() => {
	commands.length = 0;
});

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	await act(async () => {
		await queryClient.cancelQueries();
		queryClient.clear();
		sileo.clear();
	});
	document.body.replaceChildren();
});

afterAll(() => {
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
	Reflect.deleteProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__");
});

test("a refused folder picker shows an error toast with the shell's reason", async () => {
	await mount();
	expect(text()).not.toContain("Couldn't choose a folder");

	await click(button("Choose folder…"));
	await until(
		() => text().includes("Couldn't choose a folder"),
		"folder picker failure toast"
	);
	expect(text()).toContain(DIALOG_REFUSAL);
	expect(commands).toContain("plugin:dialog|open");
});

test("a refused restore picker shows the Restore failed toast", async () => {
	await mount();
	expect(text()).not.toContain("Restore failed");

	await click(button("Restore…"));
	await until(
		() => text().includes("Restore failed"),
		"restore picker failure toast"
	);
	expect(text()).toContain(DIALOG_REFUSAL);
	expect(text()).not.toContain("Restore from this backup?");
});

test("a refused save dialog for an export shows the Backup failed toast", async () => {
	await mount();
	await click(button("Export…"));
	await until(
		() => text().includes("Choose location…"),
		"export passphrase dialog"
	);
	await typeInto("storage-export-passphrase", BACKUP_PASSPHRASE);
	await typeInto("storage-export-passphrase-confirm", BACKUP_PASSPHRASE);
	expect(text()).not.toContain("Backup failed");

	await click(button("Choose location…"));
	await until(
		() => text().includes("Backup failed"),
		"export save dialog failure toast"
	);
	expect(text()).toContain(DIALOG_REFUSAL);
	expect(commands).toContain("plugin:dialog|save");
});

test("a local Core that will not restart after a profile copy is reported", async () => {
	await mount();
	const rowCopy = [...document.querySelectorAll("button")].find(
		(candidate) => candidate.textContent?.trim() === "Copy"
	);
	if (!rowCopy) {
		throw new Error(`Missing profile Copy button: ${text()}`);
	}
	await click(rowCopy);
	await until(
		() => text().includes("profile's data to dev?"),
		"profile copy confirmation"
	);
	const confirm = [...document.querySelectorAll("button")]
		.filter((candidate) => candidate.textContent?.trim() === "Copy")
		.at(-1);
	if (!confirm) {
		throw new Error(`Missing confirm Copy button: ${text()}`);
	}
	expect(text()).not.toContain("Couldn't restart local Core");

	await click(confirm);
	await until(
		() => text().includes("Couldn't restart local Core"),
		"Core restart failure toast"
	);
	expect(text()).toContain(START_REFUSAL);
	expect(commands).toEqual(
		expect.arrayContaining([
			"get_ryu_status",
			"copy_data_folder_to_profile",
			"start_ryu_core",
		])
	);
});
