import { describe, expect, it } from "bun:test";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import type {
	ApplyUpdateResult,
	ReleaseAsset,
	UpdateCheck,
} from "@/src/lib/api/update.ts";
import {
	type ComputerRun,
	canUpdateComputer,
	displayState,
	type FleetComputer,
	type FleetUpdateDeps,
	OUTCOME_GATEWAY_LEFT_BEHIND,
	restingState,
	runFleetUpdate,
	viewOf,
} from "./fleet-update.ts";

const assetFor = (name: string): ReleaseAsset => ({
	kind: "exe",
	name: `ryu-core-${name}`,
	size: 1,
	url: `https://releases.test/${name}`,
});

const verdict = (over: Partial<UpdateCheck> = {}): UpdateCheck => ({
	asset: assetFor("linux-x86_64"),
	channel: "stable",
	current: "1.0.0",
	html_url: null,
	latest: "1.1.0",
	notes: null,
	update_available: true,
	...over,
});

/** A reachable computer on 1.0.0 that was offered 1.1.0 and its own asset. */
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
		check: verdict({ asset: assetFor(name) }),
		info: { components: [], platform: "linux-x86_64", ryu_version: "1.0.0" },
	},
	target: { token: `token-${name}`, url: `http://${name}.test` },
	...over,
});

/** What an unreachable computer reads as (see `fetchNodeVersion`). */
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

const INSTALLED = "update.installed_with_gateway";

/** An apply answer as an older Core sends it: swapped, no outcome id. */
const applied = (over: Partial<ApplyUpdateResult> = {}): ApplyUpdateResult => ({
	applied: true,
	message: "node locale sentence",
	restart_required: true,
	staged_path: "/tmp/staged",
	...over,
});

interface Harness {
	deps: FleetUpdateDeps;
	events: string[];
	onRun: (key: string, run: ComputerRun | null) => void;
	runs: Map<string, ComputerRun | null>;
	sent: { asset: ReleaseAsset; target: ApiTarget }[];
}

function harness(
	applyRemote: (target: ApiTarget) => Promise<ApplyUpdateResult>,
	over: Partial<FleetUpdateDeps> = {}
): Harness {
	const events: string[] = [];
	const runs = new Map<string, ComputerRun | null>();
	const sent: { asset: ReleaseAsset; target: ApiTarget }[] = [];
	return {
		deps: {
			applyLocal: async (local) => {
				events.push(`local:${local.name}`);
			},
			applyRemote: async (target, asset) => {
				sent.push({ asset, target });
				events.push(`remote:${target.url}`);
				const result = await applyRemote(target);
				events.push(`settled:${target.url}`);
				return result;
			},
			pollAttempts: 3,
			pollIntervalMs: 0,
			readVersion: async () => "1.1.0",
			sleep: async () => undefined,
			...over,
		},
		events,
		onRun: (key, run) => {
			runs.set(key, run);
		},
		runs,
		sent,
	};
}

describe("restingState", () => {
	it("names what each computer can do before any run", () => {
		expect(restingState(computer("a", { snapshot: null }))).toBe("checking");
		expect(restingState(offline("b"))).toBe("offline");
		expect(restingState(computer("c", { checkFailed: true }))).toBe(
			"check-failed"
		);
		expect(
			restingState(
				computer("d", {
					snapshot: {
						check: verdict({ latest: "1.0.0", update_available: false }),
						info: null,
					},
				})
			)
		).toBe("up-to-date");
		expect(restingState(computer("e"))).toBe("update-available");
	});

	it("never offers a Ryu Cloud computer for a run", () => {
		const cloud = computer("cloud", { managed: true });
		expect(restingState(cloud)).toBe("automatic");
		expect(canUpdateComputer(cloud, null)).toBe(false);
	});

	it("needs the computer's own asset for a remote one only", () => {
		const noAsset = { check: verdict({ asset: null }), info: null };
		expect(restingState(computer("r", { snapshot: noAsset }))).toBe(
			"no-asset"
		);
		expect(
			restingState(computer("l", { local: true, snapshot: noAsset }))
		).toBe("update-available");
	});
});

describe("displayState", () => {
	it("keeps a finished run's result until the computer reports it done", () => {
		const pending = computer("a");
		const restart: ComputerRun = { state: "restart-needed" };
		expect(displayState(pending, restart)).toBe("restart-needed");
		// The new build is in place: a second apply would only download it again.
		expect(canUpdateComputer(pending, restart)).toBe(false);

		const done = computer("a", {
			snapshot: {
				check: verdict({
					current: "1.1.0",
					latest: "1.1.0",
					update_available: false,
				}),
				info: null,
			},
		});
		expect(displayState(done, restart)).toBe("updated");
		expect(viewOf(done, restart).version).toBe("1.1.0");
	});

	it("lets a failed computer be tried again", () => {
		const failed: ComputerRun = { error: "boom", state: "failed" };
		expect(displayState(computer("a"), failed)).toBe("failed");
		expect(canUpdateComputer(computer("a"), failed)).toBe(true);
		expect(canUpdateComputer(offline("a"), failed)).toBe(false);
	});
});

describe("runFleetUpdate", () => {
	it("updates one, reports a restart, and survives a failure", async () => {
		const run = harness(async (target) => {
			if (target.url === "http://updates.test") {
				return applied({ message_id: INSTALLED, restart_required: false });
			}
			if (target.url === "http://restart.test") {
				return applied({ message_id: INSTALLED });
			}
			throw new Error("connection refused");
		});
		await runFleetUpdate(
			[
				computer("broken"),
				computer("updates"),
				computer("restart"),
				offline("away"),
			],
			run.deps,
			run.onRun
		);

		expect(run.runs.get("http://updates.test")).toEqual({
			outcome: INSTALLED,
			state: "updated",
		});
		expect(run.runs.get("http://restart.test")).toEqual({
			outcome: INSTALLED,
			state: "restart-needed",
		});
		// The failure is the row's own, and the two after it still ran.
		expect(run.runs.get("http://broken.test")).toEqual({
			error: "connection refused",
			state: "failed",
		});
		// An offline computer is skipped: nothing is sent, the row is cleared.
		expect(run.runs.get("http://away.test")).toBeNull();
		expect(run.sent.map((call) => call.target.url).sort()).toEqual([
			"http://broken.test",
			"http://restart.test",
			"http://updates.test",
		]);
	});

	it("sends each computer the asset of its own check only", async () => {
		const run = harness(async () => applied());
		await runFleetUpdate(
			[computer("mac"), computer("linux"), computer("windows")],
			run.deps,
			run.onRun
		);
		expect(run.sent).toHaveLength(3);
		for (const call of run.sent) {
			const name = new URL(call.target.url).hostname.replace(".test", "");
			expect(call.asset).toEqual(assetFor(name));
			expect(call.target.token).toBe(`token-${name}`);
		}
	});

	it("runs this computer last, after every remote one settled", async () => {
		let release: (result: ApplyUpdateResult) => void = () => undefined;
		const gate = new Promise<ApplyUpdateResult>((resolve) => {
			release = resolve;
		});
		const run = harness(async (target) =>
			target.url === "http://slow.test" ? gate : applied()
		);
		const finished = runFleetUpdate(
			[
				computer("here", { local: true }),
				computer("slow"),
				computer("fast"),
			],
			run.deps,
			run.onRun
		);
		// Let the fast computer finish while the slow one is still applying.
		for (let turn = 0; turn < 20; turn += 1) {
			await Promise.resolve();
		}
		expect(run.events).toContain("settled:http://fast.test");
		expect(run.events).not.toContain("local:here");
		expect(run.runs.get("http://here.test")).toEqual({ state: "waiting" });

		release(applied());
		await finished;
		expect(run.events.at(-1)).toBe("local:here");
		expect(run.events.indexOf("settled:http://slow.test")).toBeLessThan(
			run.events.indexOf("local:here")
		);
		// The app's own updater took over, so the row holds no run state.
		expect(run.runs.get("http://here.test")).toBeNull();
		// This computer is never sent to the remote apply route.
		expect(run.sent.map((call) => call.target.url)).not.toContain(
			"http://here.test"
		);
	});

	it("still runs this computer when a remote one failed", async () => {
		const run = harness(() => Promise.reject(new Error("offline now")));
		await runFleetUpdate(
			[computer("here", { local: true }), computer("gone")],
			run.deps,
			run.onRun
		);
		expect(run.runs.get("http://gone.test")?.state).toBe("failed");
		expect(run.events).toContain("local:here");
	});

	it("updates at most `concurrency` remote computers at a time", async () => {
		let inFlight = 0;
		let most = 0;
		const run = harness(
			async () => {
				inFlight += 1;
				most = Math.max(most, inFlight);
				await new Promise((resolve) => setTimeout(resolve, 2));
				inFlight -= 1;
				return applied();
			},
			{ concurrency: 2 }
		);
		await runFleetUpdate(
			["a", "b", "c", "d", "e"].map((name) => computer(name)),
			run.deps,
			run.onRun
		);
		expect(run.sent).toHaveLength(5);
		expect(most).toBe(2);
	});

	it("reports a staged installer as work to finish there", async () => {
		const run = harness(async () =>
			applied({ applied: false, message_id: "update.run_installer" })
		);
		await runFleetUpdate([computer("desktop")], run.deps, run.onRun);
		expect(run.runs.get("http://desktop.test")).toEqual({
			outcome: "update.run_installer",
			state: "finish-there",
		});
	});

	it("carries the Gateway outcome and tolerates an older Core", async () => {
		const left = harness(async () =>
			applied({ message_id: OUTCOME_GATEWAY_LEFT_BEHIND })
		);
		await runFleetUpdate([computer("node")], left.deps, left.onRun);
		expect(left.runs.get("http://node.test")).toEqual({
			outcome: OUTCOME_GATEWAY_LEFT_BEHIND,
			state: "restart-needed",
		});

		// An older Core sends no `message_id`.
		const older = harness(async () => applied());
		await runFleetUpdate([computer("node")], older.deps, older.onRun);
		expect(older.runs.get("http://node.test")).toEqual({
			state: "restart-needed",
		});
	});

	it("asks for a restart when the new version never answers", async () => {
		let reads = 0;
		const run = harness(async () => applied({ restart_required: false }), {
			readVersion: async () => {
				reads += 1;
				if (reads === 1) {
					throw new Error("restarting");
				}
				return "1.0.0";
			},
		});
		await runFleetUpdate([computer("node")], run.deps, run.onRun);
		expect(reads).toBe(3);
		expect(run.runs.get("http://node.test")?.state).toBe("restart-needed");
	});
});
