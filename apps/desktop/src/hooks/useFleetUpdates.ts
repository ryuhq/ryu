// apps/desktop/src/hooks/useFleetUpdates.ts
//
// The computers this app is connected to, each with its installed version and
// update verdict, plus the "Update all computers" run. The loop and its rules
// live in `lib/fleet-update.ts`; this hook only joins them to the node list,
// the query cache and the two updaters.
//
// Nothing is read while the list holds no remote computer: a single computer
// is already covered by the app's own update row, and must not pay for this.

import { useLiteralMessages } from "@ryu/i18n/react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { applyReleaseUpdate } from "@/src/components/updater/AutoUpdater-node-update.ts";
import { toTarget } from "@/src/lib/api/client.ts";
import { fetchNodeVersion } from "@/src/lib/api/node-version.ts";
import {
	applyNodeUpdate,
	getVersionInfo,
	updateCheckFailed,
} from "@/src/lib/api/update.ts";
import {
	type ComputerRun,
	type FleetComputer,
	type FleetComputerView,
	type FleetUpdateDeps,
	runFleetUpdate,
	viewOf,
} from "@/src/lib/fleet-update.ts";
import {
	isLocalNode,
	type Node,
	useNodeStore,
} from "@/src/store/useNodeStore.ts";

/** Query key prefix of the per-computer reads. */
const FLEET_VERSION_KEY = "fleet-node-version";
/**
 * Slower than the node selector's minute: this runs for every configured
 * computer while the app is open, and the tray's refresh action reads at once.
 */
const REFRESH_MS = 5 * 60_000;

export interface FleetUpdates {
	computers: readonly FleetComputerView[];
	/** Read every computer again. */
	refresh: () => void;
	/** Remote computers a run would act on; this one is counted elsewhere. */
	remoteUpdatable: number;
	running: boolean;
	/** Computers a run would act on. */
	updatable: number;
	updateAll: () => Promise<void>;
	updateOne: (key: string) => Promise<void>;
	/** Whether the table has anything to show. */
	visible: boolean;
}

const normalizeUrl = (url: string) => url.replace(/\/$/, "");

/** The node list with one entry per URL, in its own order. */
function uniqueNodes(nodes: readonly Node[]): Node[] {
	const seen = new Set<string>();
	const unique: Node[] = [];
	for (const node of nodes) {
		const key = normalizeUrl(node.url);
		if (!seen.has(key)) {
			seen.add(key);
			unique.push(node);
		}
	}
	return unique;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

export function useFleetUpdates(): FleetUpdates {
	const nodes = useNodeStore((state) => state.nodes);
	const tl = useLiteralMessages();
	const queryClient = useQueryClient();
	const [runs, setRuns] = useState<Record<string, ComputerRun>>({});
	const [running, setRunning] = useState(false);
	// A second click while a run is starting must not start a second run.
	const runningRef = useRef(false);

	const unique = uniqueNodes(nodes);
	const hasRemote = unique.some((node) => !isLocalNode(node));
	const results = useQueries({
		queries: unique.map((node) => {
			const target = toTarget(node);
			// The lapsed updates window clamps THIS app's own computer only; a
			// remote computer has its own owner (see `CheckForUpdateOptions`).
			const clamp = isLocalNode(node);
			return {
				enabled: hasRemote,
				queryFn: ({ signal }: { signal: AbortSignal }) =>
					fetchNodeVersion(target, { clamp, signal }),
				queryKey: [
					FLEET_VERSION_KEY,
					target.url,
					target.token ?? null,
					target.userJwt ?? null,
				],
				refetchInterval: REFRESH_MS,
				retry: false,
			};
		}),
	});

	const computers: FleetComputerView[] = unique.map((node, index) => {
		const snapshot = results[index]?.data ?? null;
		const computer: FleetComputer = {
			checkFailed: snapshot ? updateCheckFailed(snapshot.check) : false,
			key: normalizeUrl(node.url),
			local: isLocalNode(node),
			managed: node.managed === true,
			name: node.name,
			snapshot,
			target: toTarget(node),
		};
		return viewOf(computer, runs[computer.key] ?? null);
	});

	const refresh = () => {
		queryClient
			.invalidateQueries({ queryKey: [FLEET_VERSION_KEY] })
			.catch(() => undefined);
	};

	const setRun = (key: string, run: ComputerRun | null) => {
		setRuns((previous) => {
			const kept = Object.entries(previous).filter(([other]) => other !== key);
			return Object.fromEntries(run ? [...kept, [key, run]] : kept);
		});
	};

	const deps: FleetUpdateDeps = {
		// `applyReleaseUpdate` is the single definition of "which updater is the
		// right one"; for this computer it hands over to the app's own updater.
		applyLocal: async (computer, check) => {
			await applyReleaseUpdate(
				computer.target,
				{ url: computer.target.url },
				check,
				tl
			);
		},
		applyRemote: applyNodeUpdate,
		readVersion: async (target) => (await getVersionInfo(target)).ryu_version,
		sleep,
	};

	const start = async (targets: readonly FleetComputer[]) => {
		if (runningRef.current || targets.length === 0) {
			return;
		}
		runningRef.current = true;
		setRunning(true);
		try {
			await runFleetUpdate(targets, deps, setRun);
		} finally {
			runningRef.current = false;
			setRunning(false);
			refresh();
		}
	};

	const updatable = computers.filter((view) => view.canUpdate);
	return {
		computers,
		refresh,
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
		// Shown once any computer has something to do, and kept while this
		// session's results are on screen.
		visible:
			hasRemote &&
			(computers.some((view) => view.state === "update-available") ||
				Object.keys(runs).length > 0),
	};
}
