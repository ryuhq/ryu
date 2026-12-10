import { afterAll, afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// "Manage cloud servers" hands the organizations page to the native shell.
// When the shell refuses (no default browser), the click must say so in an
// error toast instead of doing nothing.
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const REFUSAL = "open_external: no default browser";
const opened: string[] = [];
Reflect.set(window, "__TAURI_INTERNALS__", {
	invoke: (command: string, args: { url?: string } | undefined) => {
		if (command === "open_external" && args?.url) {
			opened.push(args.url);
			return Promise.reject(new Error(REFUSAL));
		}
		return Promise.resolve(undefined);
	},
	transformCallback: () => 0,
});

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { openManageCloudServers } = await import("./NodeSelector-status.tsx");

let root: ReturnType<typeof createRoot> | null = null;

function text(): string {
	return (document.body.textContent ?? "").replace(/\s+/g, " ");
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
});

test("a refused cloud servers open shows an error toast with the shell's reason", async () => {
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				<button onClick={openManageCloudServers} type="button">
					Manage cloud servers
				</button>
				<Toaster position="bottom-right" />
			</>
		)
	);
	expect(text()).not.toContain("Couldn't open the link");

	await act(async () => container.querySelector("button")?.click());
	const deadline = Date.now() + 5000;
	while (!text().includes("Couldn't open the link")) {
		if (Date.now() >= deadline) {
			throw new Error(`No open failure toast: ${text()}`);
		}
		await act(async () => {
			await Bun.sleep(5);
		});
	}
	expect(text()).toContain(REFUSAL);
	expect(opened).toHaveLength(1);
	expect(opened[0]).toEndWith("/organizations");
});
