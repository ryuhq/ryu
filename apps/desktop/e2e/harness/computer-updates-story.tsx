// Standalone browser story for the "Computers" section of the Downloads tray
// (`src/components/downloads/ComputerUpdates.tsx`).
//
// The REAL section over the REAL run loop (`src/lib/fleet-update.ts`), with the
// computers and every network effect faked, so a browser can show what one
// press of "Update all computers" does to each row: no Core, no release and no
// second machine needed. `?hidden=1` renders the tray as it is for a user with
// a single computer, where the section draws nothing.
//
// The fake computers answer after a short delay on purpose: the spec takes a
// screenshot while rows are still "Updating…" and "Waiting".

import { I18nProvider } from "@ryu/i18n/react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ComputerUpdates } from "../../src/components/downloads/ComputerUpdates.tsx";
import type { FleetUpdates } from "../../src/hooks/useFleetUpdates.ts";
import type { ApiTarget } from "../../src/lib/api/client.ts";
import type {
	ApplyUpdateResult,
	UpdateCheck,
} from "../../src/lib/api/update.ts";
import {
	type ComputerRun,
	type FleetComputer,
	type FleetUpdateDeps,
	runFleetUpdate,
	viewOf,
} from "../../src/lib/fleet-update.ts";
import "../../src/index.css";

const APPLY_DELAY_MS = 700;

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

const COMPUTERS: readonly FleetComputer[] = [
	computer("here", { local: true }),
	computer("build-server"),
	computer("home-nas"),
	computer("studio-mac"),
	computer("old-laptop"),
	computer("ryu-cloud", { managed: true }),
	computer("office-pc", {
		snapshot: {
			check: verdict({
				asset: null,
				current: "",
				latest: "",
				update_available: false,
			}),
			info: null,
		},
	}),
];

const sleep = (ms: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, ms);
	});

const applied = (over: Partial<ApplyUpdateResult>): ApplyUpdateResult => ({
	applied: true,
	message: "",
	message_id: "update.installed_with_gateway",
	restart_required: true,
	staged_path: "/tmp/staged",
	...over,
});

/** What each fake computer answers to an apply. */
async function applyRemote(target: ApiTarget): Promise<ApplyUpdateResult> {
	await sleep(APPLY_DELAY_MS);
	if (target.url === "http://build-server.test") {
		return applied({ restart_required: false });
	}
	if (target.url === "http://home-nas.test") {
		return applied({});
	}
	if (target.url === "http://studio-mac.test") {
		return applied({ applied: false, message_id: "update.run_installer" });
	}
	throw new Error("connection refused");
}

const DEPS: FleetUpdateDeps = {
	applyLocal: () => sleep(APPLY_DELAY_MS),
	applyRemote,
	pollAttempts: 3,
	pollIntervalMs: 200,
	readVersion: () => Promise.resolve("1.1.0"),
	sleep,
};

function ComputerUpdatesStory({ hidden }: { hidden: boolean }) {
	const [runs, setRuns] = useState<Record<string, ComputerRun>>({});
	const [running, setRunning] = useState(false);
	const views = COMPUTERS.map((entry) =>
		viewOf(entry, runs[entry.key] ?? null)
	);
	const updatable = views.filter((view) => view.canUpdate);
	const start = async (targets: readonly FleetComputer[]) => {
		setRunning(true);
		await runFleetUpdate(targets, DEPS, (key, run) => {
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
		visible: !hidden,
	};
	return (
		<main className="min-h-screen bg-background p-6 text-foreground">
			<section
				className="w-96 rounded-2xl border bg-popover p-2"
				data-testid="story-panel"
			>
				<ComputerUpdates fleet={fleet} />
				<p className="px-2 py-2 text-muted-foreground text-xs">
					{hidden ? "Tray body without the section" : "Rest of the tray"}
				</p>
			</section>
		</main>
	);
}

const root = document.getElementById("root");
if (root) {
	const hidden = new URLSearchParams(window.location.search).has("hidden");
	createRoot(root).render(
		<I18nProvider
			autoLocalizeDom={false}
			initialLocale="en"
			initialPackId={null}
		>
			<ComputerUpdatesStory hidden={hidden} />
		</I18nProvider>
	);
}
