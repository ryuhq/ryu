import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { LiteralMessage } from "@ryu/i18n/react";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import type { FleetUpdates } from "@/src/hooks/useFleetUpdates.ts";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import type { ApplyUpdateResult, UpdateCheck } from "@/src/lib/api/update.ts";
import type {
	ComputerRun,
	FleetComputer,
	FleetUpdateDeps,
} from "@/src/lib/fleet-update.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
Reflect.set(Element.prototype, "getAnimations", () => []);

const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { I18nProvider } = await import("@ryu/i18n/react");
const { registerLiteralCatalogLoader } = await import("@ryu/i18n/core");
const { OUTCOME_GATEWAY_LEFT_BEHIND, runFleetUpdate, viewOf } = await import(
	"@/src/lib/fleet-update.ts"
);
const { ComputerUpdates, computerStateLabel } = await import(
	"./ComputerUpdates.tsx"
);

const NODE_SENTENCE = "Sentence in the node's own language";

const verdict = (over: Partial<UpdateCheck> = {}): UpdateCheck => ({
	asset: { kind: "exe", name: "ryu-core", size: 1, url: "https://r.test/a" },
	channel: "stable",
	current: "1.0.0",
	html_url: null,
	latest: "1.1.0",
	notes: null,
	update_available: true,
	...over,
});

/** A reachable computer on 1.0.0 that was offered 1.1.0. */
const computer = (
	name: string,
	over: Partial<FleetComputer> = {}
): FleetComputer => ({
	checkFailed: false,
	key: `http://${name}.test`,
	local: false,
	managed: false,
	name,
	snapshot: {
		check: verdict(),
		info: { components: [], platform: "linux-x86_64", ryu_version: "1.0.0" },
	},
	target: { token: null, url: `http://${name}.test` },
	...over,
});

const offline = (name: string): FleetComputer =>
	computer(name, {
		snapshot: {
			check: verdict({
				asset: null,
				current: "",
				latest: "",
				update_available: false,
			}),
			info: null,
		},
	});

const applied = (over: Partial<ApplyUpdateResult> = {}): ApplyUpdateResult => ({
	applied: true,
	message: NODE_SENTENCE,
	message_id: "update.installed_with_gateway",
	restart_required: true,
	staged_path: "/tmp/staged",
	...over,
});

/** The fake computers of the run test, keyed by what their apply answers. */
function applyByName(target: ApiTarget): Promise<ApplyUpdateResult> {
	if (target.url === "http://updates.test") {
		return Promise.resolve(applied({ restart_required: false }));
	}
	if (target.url === "http://restart.test") {
		return Promise.resolve(applied());
	}
	return Promise.reject(new Error("connection refused"));
}

/**
 * The table over the real run loop, with every effect faked. It stands in for
 * `useFleetUpdates`, which adds only the node list and the query cache.
 */
function Harness({
	computers,
	events,
}: {
	computers: readonly FleetComputer[];
	events: string[];
}) {
	const [runs, setRuns] = useState<Record<string, ComputerRun>>({});
	const [running, setRunning] = useState(false);
	const views = computers.map((entry) =>
		viewOf(entry, runs[entry.key] ?? null)
	);
	const updatable = views.filter((view) => view.canUpdate);
	const deps: FleetUpdateDeps = {
		applyLocal: (local) => {
			events.push(`local:${local.name}`);
			return Promise.resolve();
		},
		applyRemote: (target) => {
			events.push(`remote:${target.url}`);
			return applyByName(target);
		},
		pollAttempts: 2,
		pollIntervalMs: 0,
		readVersion: () => Promise.resolve("1.1.0"),
		sleep: () => Promise.resolve(),
	};
	const start = async (targets: readonly FleetComputer[]) => {
		setRunning(true);
		await runFleetUpdate(targets, deps, (key, run) => {
			setRuns((previous) => {
				const kept = Object.entries(previous).filter(
					([other]) => other !== key
				);
				return Object.fromEntries(run ? [...kept, [key, run]] : kept);
			});
		});
		setRunning(false);
	};
	const fleet: FleetUpdates = {
		computers: views,
		refresh: () => undefined,
		remoteUpdatable: updatable.filter((view) => !view.computer.local).length,
		running,
		updatable: updatable.length,
		updateAll: () => start(updatable.map((view) => view.computer)),
		updateOne: (key) =>
			start(
				updatable
					.filter((view) => view.computer.key === key)
					.map((view) => view.computer)
			),
		visible: true,
	};
	return <ComputerUpdates fleet={fleet} />;
}

/** A fixed table, for the states no run is needed to reach. */
function fixedFleet(
	computers: readonly FleetComputer[],
	over: Partial<FleetUpdates> = {}
): FleetUpdates {
	const views = computers.map((entry) => viewOf(entry, null));
	const updatable = views.filter((view) => view.canUpdate);
	return {
		computers: views,
		refresh: () => undefined,
		remoteUpdatable: updatable.filter((view) => !view.computer.local).length,
		running: false,
		updatable: updatable.length,
		updateAll: () => Promise.resolve(),
		updateOne: () => Promise.resolve(),
		visible: true,
		...over,
	};
}

const roots: Root[] = [];

beforeEach(() => {
	registerLiteralCatalogLoader(() => ({}));
});

afterEach(async () => {
	await act(async () => {
		for (const root of roots.splice(0)) {
			root.unmount();
		}
		await Promise.resolve();
	});
	document.body.replaceChildren();
	registerLiteralCatalogLoader(null);
});

async function render(node: ReactNode): Promise<HTMLElement> {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	roots.push(root);
	await act(async () => {
		root.render(
			<I18nProvider
				autoLocalizeDom={false}
				initialLocale="en"
				initialPackId={null}
			>
				{node}
			</I18nProvider>
		);
		await Bun.sleep(20);
	});
	return container;
}

function buttonNamed(container: HTMLElement, text: string): HTMLButtonElement {
	const found = Array.from(container.querySelectorAll("button")).find(
		(button) => button.textContent === text
	);
	if (!found) {
		throw new Error(`no button "${text}"`);
	}
	return found;
}

/** The title and the meta line of the row titled `name`. */
function rowText(container: HTMLElement, name: string): string {
	const title = Array.from(container.querySelectorAll("span")).find(
		(span) => span.textContent === name
	);
	return title?.parentElement?.parentElement?.textContent ?? "";
}

async function click(button: HTMLButtonElement): Promise<void> {
	await act(async () => {
		button.click();
		await Bun.sleep(30);
	});
}

describe("ComputerUpdates", () => {
	test("renders nothing while no computer has anything to do", async () => {
		const container = await render(
			<ComputerUpdates
				fleet={fixedFleet([computer("a")], { visible: false })}
			/>
		);
		expect(container.textContent).toBe("");
	});

	test("lists every computer with its version and state", async () => {
		const container = await render(
			<ComputerUpdates
				fleet={fixedFleet([
					computer("here", { local: true }),
					computer("server"),
					offline("away"),
					computer("cloud", { managed: true }),
				])}
			/>
		);
		expect(container.textContent).toContain("Computers");
		// This computer is named by what it is, not by its node name.
		expect(rowText(container, "This computer")).toContain("Update available");
		expect(rowText(container, "server")).toContain("1.0.0");
		expect(rowText(container, "server")).toContain("1.1.0");
		expect(rowText(container, "away")).toContain("Offline");
		expect(rowText(container, "cloud")).toContain(
			"Updates itself automatically"
		);
		// Only the two computers a run can act on get a button, and each button
		// says which computer it updates.
		const named = Array.from(container.querySelectorAll("button[aria-label]"))
			.map((button) => button.getAttribute("aria-label"))
			.sort();
		expect(named).toEqual(["Update This computer", "Update server"]);
	});

	test("one press updates every computer and keeps each result", async () => {
		const events: string[] = [];
		const container = await render(
			<Harness
				computers={[
					computer("here", { local: true }),
					computer("broken"),
					computer("updates"),
					computer("restart"),
					offline("away"),
				]}
				events={events}
			/>
		);
		await click(buttonNamed(container, "Update all computers"));

		expect(rowText(container, "updates")).toContain("Updated");
		expect(rowText(container, "updates")).toContain("v1.1.0");
		expect(rowText(container, "restart")).toContain(
			"Restart Ryu on that computer to finish the update"
		);
		// The failure stays on its own row, with the reason, and can be retried.
		expect(rowText(container, "broken")).toContain("Update failed");
		expect(rowText(container, "broken")).toContain("connection refused");
		expect(
			container.querySelector('button[aria-label="Update broken"]')
		).not.toBeNull();
		expect(rowText(container, "away")).toContain("Offline");
		// The outcome is worded from its id, never with the node's own sentence.
		expect(container.textContent).not.toContain(NODE_SENTENCE);

		// The offline computer was never called, and this computer went last.
		expect(events).not.toContain("remote:http://away.test");
		expect(events).not.toContain("remote:http://here.test");
		expect(events.filter((event) => event.startsWith("remote:"))).toHaveLength(
			3
		);
		expect(events.at(-1)).toBe("local:here");
	});

	test("a row's button updates that computer only", async () => {
		const events: string[] = [];
		const container = await render(
			<Harness
				computers={[computer("updates"), computer("restart")]}
				events={events}
			/>
		);
		const button = container.querySelector<HTMLButtonElement>(
			'button[aria-label="Update restart"]'
		);
		if (!button) {
			throw new Error("no row button");
		}
		await click(button);
		expect(events).toEqual(["remote:http://restart.test"]);
		expect(rowText(container, "updates")).toContain("Update available");
	});

	test("locks every action while a run is going", async () => {
		const container = await render(
			<ComputerUpdates
				fleet={fixedFleet([computer("a"), computer("b")], { running: true })}
			/>
		);
		const buttons = Array.from(container.querySelectorAll("button"));
		expect(buttons.length).toBeGreaterThan(0);
		expect(buttons.every((button) => button.disabled)).toBe(true);
		expect(container.textContent).not.toContain("Update all computers");
	});
});

describe("computerStateLabel", () => {
	const tl: LiteralMessage = (source) => source;

	test("tells a Gateway left behind apart from a plain restart", () => {
		const view = viewOf(computer("node"), {
			outcome: OUTCOME_GATEWAY_LEFT_BEHIND,
			state: "restart-needed",
		});
		expect(computerStateLabel(view, tl)).toBe(
			"Core is updated but the Gateway is not. Check that computer."
		);
		expect(
			computerStateLabel(
				viewOf(computer("node"), { state: "restart-needed" }),
				tl
			)
		).toBe("Restart Ryu on that computer to finish the update");
	});

	test("words a staged installer and a missing asset as work elsewhere", () => {
		expect(
			computerStateLabel(
				viewOf(computer("desktop"), { state: "finish-there" }),
				tl
			)
		).toBe("Open Ryu on that computer to finish the update");
		const noAsset = computer("odd", {
			snapshot: { check: verdict({ asset: null }), info: null },
		});
		expect(computerStateLabel(viewOf(noAsset, null), tl)).toBe(
			"Cannot be updated from here"
		);
	});
});
