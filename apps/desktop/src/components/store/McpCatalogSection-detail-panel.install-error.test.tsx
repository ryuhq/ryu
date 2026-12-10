import { afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// The detail panel's "Add server" button runs the catalog's install. The
// install hook keeps no error state, so a refused install must reach the
// person as an error toast instead of vanishing.
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { McpDetailPanel } = await import(
	"./McpCatalogSection-detail-panel.tsx"
);

const SERVER_ID = "io.github.fixture/files";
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

test("a refused Add server shows an error toast with the reason", async () => {
	let installs = 0;
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				<McpDetailPanel
					detail={{
						card: {
							description: "Reads fixture files",
							hasPackages: true,
							hasRemotes: false,
							id: SERVER_ID,
							installed: false,
							name: "Fixture Files",
							transports: ["stdio"],
							version: "1.2.0",
						},
						packages: [],
						remotes: [],
					}}
					error={null}
					install={() => {
						installs += 1;
						return Promise.reject(new Error("registry unreachable"));
					}}
					installing={null}
					loading={false}
					selectedId={SERVER_ID}
				/>
				<Toaster position="bottom-right" />
			</>
		)
	);
	const add = [...document.querySelectorAll("button")].find((candidate) =>
		candidate.textContent?.includes("Add server")
	);
	if (!add) {
		throw new Error(`Missing Add server button: ${text()}`);
	}
	expect(text()).not.toContain("Couldn't add this MCP server");

	await act(async () => add.click());
	const deadline = Date.now() + 5000;
	while (!text().includes("Couldn't add this MCP server")) {
		if (Date.now() >= deadline) {
			throw new Error(`No install failure toast: ${text()}`);
		}
		await act(async () => {
			await Bun.sleep(5);
		});
	}
	expect(text()).toContain("registry unreachable");
	expect(installs).toBe(1);
});
