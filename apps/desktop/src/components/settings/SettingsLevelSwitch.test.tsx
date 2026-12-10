// The level switch at the top of both settings sidebars: which levels it
// shows on a surface, and which one is marked as the level a person is in.
//
// The switch is mounted in a DOM, not rendered to a string on the server: a
// server render reads the initial state of a store, so the product mode a
// test sets would never reach the switch.

import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ContextType } from "react";

const ownsDom = globalThis.document === undefined;
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { createRoot } = await import("react-dom/client");
const { TabsContext } = await import("@/src/contexts/TabsContext.tsx");
const { readInterfaceLevel } = await import("@/src/lib/interface-level.ts");
const { useProductModeStore } = await import("@/src/lib/product-mode.ts");
const { useGatewayDialog } = await import("@/src/store/useGatewayDialog.ts");
const { SettingsLevelSwitch } = await import("./SettingsLevelSwitch.tsx");

type TabsHost = NonNullable<ContextType<typeof TabsContext>>;

// The switch only reads `openTab` from the tab host.
const TABS_HOST = { openTab: () => "tab" } as unknown as TabsHost;

const INITIAL_MODE = useProductModeStore.getState();

/** The markup of the switch on one surface. */
async function render(
	level: "app" | "computer",
	options: { console: boolean; tabs: boolean }
): Promise<string> {
	useProductModeStore.setState({
		consoleAccess: options.console,
		requestedMode: options.console ? "console" : "bot",
	});
	const node = <SettingsLevelSwitch level={level} onLeave={() => undefined} />;
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => {
		root.render(
			options.tabs ? (
				<TabsContext.Provider value={TABS_HOST}>{node}</TabsContext.Provider>
			) : (
				node
			)
		);
	});
	const markup = container.innerHTML;
	await act(async () => {
		root.unmount();
	});
	container.remove();
	return markup;
}

/** The text of every choice, and the text of the pressed one. */
function choices(markup: string): { all: string[]; pressed: string[] } {
	const items = [
		...markup.matchAll(
			/<button\b([^>]*data-slot="toggle-group-item"[^>]*)>(.*?)<\/button>/gs
		),
	].map((m) => ({
		attributes: m[1] ?? "",
		text: (m[2] ?? "").replace(/<[^>]+>/g, "").trim(),
	}));
	return {
		all: items.map((i) => i.text),
		pressed: items
			.filter((i) => /aria-pressed="true"/.test(i.attributes))
			.map((i) => i.text),
	};
}

afterEach(() => {
	useProductModeStore.setState({
		consoleAccess: INITIAL_MODE.consoleAccess,
		requestedMode: INITIAL_MODE.requestedMode,
	});
	useGatewayDialog.setState({ open: false, section: "overview" });
});

afterAll(async () => {
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

describe("SettingsLevelSwitch", () => {
	it("shows App, Computer and Bot in App settings and marks App", async () => {
		const { all, pressed } = choices(
			await render("app", { console: true, tabs: true })
		);
		expect(all).toEqual(["App", "Computer", "Bot"]);
		expect(pressed).toEqual(["App"]);
	});

	it("marks Computer in Computer settings", async () => {
		const { all, pressed } = choices(
			await render("computer", { console: true, tabs: true })
		);
		expect(all).toEqual(["App", "Computer", "Bot"]);
		expect(pressed).toEqual(["Computer"]);
	});

	it("leaves out Computer where Computer settings cannot open", async () => {
		const { all } = choices(
			await render("app", { console: false, tabs: true })
		);
		expect(all).toEqual(["App", "Bot"]);
	});

	it("leaves out Bot where no tab can open", async () => {
		const { all } = choices(
			await render("app", { console: true, tabs: false })
		);
		expect(all).toEqual(["App", "Computer"]);
	});

	it("is not shown when App is the only level on the surface", async () => {
		expect(await render("app", { console: false, tabs: false })).toBe("");
	});

	it("opens Computer settings on Overview in the simple interface too", async () => {
		// The simple interface is the default one. The picker rows open the
		// pane "Computer use" there; the switch changes the level, so it opens
		// the first section of that level, as the old link row did.
		expect(readInterfaceLevel()).toBe("simple");
		useProductModeStore.setState({
			consoleAccess: true,
			requestedMode: "console",
		});
		// A section left over from an earlier deep link must not decide it.
		useGatewayDialog.setState({ open: false, section: "computer" });
		let left = 0;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => {
			root.render(
				<TabsContext.Provider value={TABS_HOST}>
					<SettingsLevelSwitch
						level="app"
						onLeave={() => {
							left += 1;
						}}
					/>
				</TabsContext.Provider>
			);
		});
		const computer = [
			...container.querySelectorAll<HTMLButtonElement>(
				'button[data-slot="toggle-group-item"]'
			),
		].find((button) => button.textContent?.trim() === "Computer");
		if (!computer) {
			throw new Error("the switch shows no choice named Computer");
		}
		await act(async () => {
			computer.click();
		});
		const { open, section } = useGatewayDialog.getState();
		await act(async () => {
			root.unmount();
		});
		container.remove();
		expect(left).toBe(1);
		expect(open).toBe(true);
		expect(section).toBe("overview");
	});

	it("names the group for assistive technology", async () => {
		expect(await render("app", { console: true, tabs: true })).toContain(
			'aria-label="Settings"'
		);
	});
});
