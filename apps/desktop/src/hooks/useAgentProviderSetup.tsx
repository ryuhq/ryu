// apps/desktop/src/hooks/useAgentProviderSetup.tsx
//
// The engine list of the bot editor, and the ONE place in it that can start
// `POST /api/agents/catalog/install`.
//
// The list is Core's whole agent catalog, read through the same hook the Store
// and the composer picker use (`useAgentsCatalog`), so the three surfaces share
// one cached answer and one install function. The catalog is read again when
// the editor opens and when the window regains focus; nothing polls.
//
// A setup starts in `startSetup`, and `startSetup` is called from exactly two
// places: `pick` (a click, or Enter or Space, on a row of the list) and
// `setUpChosen` (the Set up and Retry buttons). No effect calls it, so opening
// the editor, a render, focus, a default, a stored draft, a template or an
// imported bot can put a provider id into the editor without starting anything.
// `startSetup` itself refuses a provider that is ready, blocked or not
// available, a locked bot, a user the node does not allow to install, and a
// second call while the first is still running.

import type {
	AgentProviderRow,
	AgentProviderStatus,
} from "@ryu/blocks/desktop/agent-edit-provider-field.tsx";
import { useLiteralMessages } from "@ryu/i18n/react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAgentsCatalog } from "@/src/hooks/useAgentsCatalog.ts";
import { AgentCatalogLogo } from "@/src/lib/agent-catalog-logo.tsx";
import { AgentLogo } from "@/src/lib/agent-logos.tsx";
import {
	buildProviderEntries,
	canSetUp,
	type ProviderEntry,
	type ProviderSetup,
	providerStatusOf,
	rowStateOf,
} from "@/src/lib/agent-provider-rows.ts";
import { fetchPolicyBlockedAgentIds } from "@/src/lib/api/agent-catalog-policy.ts";
import { ApiError, type ApiTarget } from "@/src/lib/api/client.ts";
import { fetchAppLifecycleCapabilities } from "@/src/lib/api/plugins-app-queries.ts";
import { observeQueryFocus } from "@/src/lib/query-focus.ts";

/** Whether this user may add an agent on the node: Core's own answer. */
export type InstallPermission = "allowed" | "denied" | "pending";

const NO_BLOCKED_IDS: ReadonlySet<string> = new Set();

// A session is one run of the app: the sentence that says what a setup does is
// shown for the first setup a pick starts, and not again until a restart.
let explainedThisSession = false;

/** Test seam: forget that a setup was explained in this session. */
export function resetProviderSetupSession(): void {
	explainedThisSession = false;
}

/** Why a setup failed, in the node's own words when it sent any. */
function failureReason(error: unknown): string | null {
	if (error instanceof ApiError && error.serverMessage) {
		return error.serverMessage;
	}
	return error instanceof Error ? error.message : null;
}

export interface AgentProviderSetupInput {
	/** The bot's chosen engine id; empty for none and for the custom command. */
	chosenId: string;
	/** The bot is locked: nothing can be chosen and nothing set up. */
	disabled: boolean;
	/** Store a choice in the form. Chooses only; it never installs. */
	onChoose: (engineId: string) => void;
	/** The added agents, by engine id and name (`GET /api/agents`). */
	roster: readonly { id: string; label: string }[];
	target: ApiTarget;
}

export function useAgentProviderSetup({
	chosenId,
	disabled,
	onChoose,
	roster,
	target,
}: AgentProviderSetupInput) {
	const tl = useLiteralMessages();
	const catalog = useAgentsCatalog();
	// The two reads below belong to the editor, so they are fresh each time it
	// opens and, like the app's other live reads, again on window focus.
	const policy = useQuery({
		queryFn: () => fetchPolicyBlockedAgentIds(target),
		queryKey: ["agents", "catalog-policy", target.url],
		refetchOnWindowFocus: true,
		staleTime: 0,
	});
	const capabilities = useQuery({
		queryFn: () => fetchAppLifecycleCapabilities(target),
		queryKey: ["plugins", "lifecycle-capabilities", target.url],
		refetchOnWindowFocus: true,
		staleTime: 0,
	});
	// "denied" only on the node's own no. While the answer is on its way a setup
	// waits for it. When the read fails the editor does not guess: Core checks
	// the same permission on the install route and refuses there.
	let permission: InstallPermission = "allowed";
	if (capabilities.data) {
		permission =
			capabilities.data.permissions["app.install"] === false
				? "denied"
				: "allowed";
	} else if (!capabilities.isError) {
		permission = "pending";
	}

	const [setups, setSetups] = useState<ReadonlyMap<string, ProviderSetup>>(
		() => new Map()
	);
	const [justReadyId, setJustReadyId] = useState<string | null>(null);
	const [explainedId, setExplainedId] = useState<string | null>(null);
	// Synchronous, so a second click that lands before React renders again
	// still finds the first setup running.
	const running = useRef(new Set<string>());
	const mounted = useRef(true);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	const entries = useMemo(
		() =>
			buildProviderEntries({
				blockedIds: policy.data ?? NO_BLOCKED_IDS,
				catalog: catalog.agents,
				roster,
			}),
		[catalog.agents, policy.data, roster]
	);

	// The callbacks below read the latest values through this ref, so their
	// identity never changes and no effect has a reason to re-run them.
	const latest = useRef({
		chosenId,
		disabled,
		entries,
		install: catalog.install,
		onChoose,
		permission,
		reload: catalog.reload,
	});
	latest.current = {
		chosenId,
		disabled,
		entries,
		install: catalog.install,
		onChoose,
		permission,
		reload: catalog.reload,
	};

	// Refresh the catalog when the editor opens and when the window regains
	// focus. This effect reads only: it never reaches `startSetup`.
	const catalogLoadingAtMount = useRef(catalog.loading);
	useEffect(() => {
		const refresh = () => {
			latest.current.reload().catch(() => undefined);
		};
		// The first read is already on its way when nothing was cached.
		if (!catalogLoadingAtMount.current) {
			refresh();
		}
		let focused: boolean | null = null;
		return observeQueryFocus((next) => {
			if (next && focused === false) {
				refresh();
			}
			focused = next;
		});
	}, []);

	/** The one call site of the install route in the editor. */
	const startSetup = useCallback((engineId: string) => {
		const now = latest.current;
		const entry = now.entries.find(
			(candidate) => candidate.engineId === engineId
		);
		if (!entry) {
			return;
		}
		if (
			!canSetUp(entry.state) ||
			now.disabled ||
			now.permission !== "allowed" ||
			running.current.has(engineId)
		) {
			return;
		}
		running.current.add(engineId);
		if (!explainedThisSession) {
			explainedThisSession = true;
			setExplainedId(engineId);
		}
		setJustReadyId(null);
		setSetups((previous) =>
			new Map(previous).set(engineId, { phase: "running" })
		);
		now
			.install(entry.installId)
			.then(
				() => {
					if (!mounted.current) {
						return;
					}
					setSetups((previous) => {
						const next = new Map(previous);
						next.delete(engineId);
						return next;
					});
					setJustReadyId(engineId);
				},
				(error: unknown) => {
					if (!mounted.current) {
						return;
					}
					setSetups((previous) =>
						new Map(previous).set(engineId, {
							phase: "failed",
							reason: failureReason(error),
						})
					);
				}
			)
			.finally(() => {
				running.current.delete(engineId);
			});
	}, []);

	/** A click, or Enter or Space, on one row of the engine list. */
	const pick = useCallback(
		(engineId: string) => {
			const now = latest.current;
			if (now.disabled) {
				return;
			}
			const entry = now.entries.find(
				(candidate) => candidate.engineId === engineId
			);
			// A blocked or unavailable provider cannot be chosen from the list.
			if (entry?.state === "blocked" || entry?.state === "unavailable") {
				return;
			}
			now.onChoose(engineId);
			setJustReadyId(null);
			startSetup(engineId);
		},
		[startSetup]
	);

	/** The Set up and Retry buttons: set up the provider the bot points at. */
	const setUpChosen = useCallback(() => {
		startSetup(latest.current.chosenId);
	}, [startSetup]);

	const rows = useMemo<AgentProviderRow[]>(
		() =>
			entries.map((entry: ProviderEntry) => ({
				id: entry.engineId,
				logo: entry.entry ? (
					<AgentCatalogLogo entry={entry.entry} size="18px" />
				) : (
					<AgentLogo engine={entry.engineId} size="18px" />
				),
				name: entry.name,
				state: rowStateOf(entry, setups.get(entry.engineId)),
				upFront: entry.state === "ready" || entry.state === "found",
			})),
		[entries, setups]
	);

	const readyIds = useMemo(
		() => new Set(roster.map((option) => option.id)),
		[roster]
	);
	const status = useMemo<AgentProviderStatus | null>(() => {
		const found = providerStatusOf({
			catalogLoading: catalog.loading,
			chosenId,
			entries,
			justReadyId,
			mayInstall: permission !== "denied",
			readyIds,
			setups,
		});
		if (!found) {
			return null;
		}
		return {
			...found,
			canSetUp: permission === "allowed" && !disabled,
			// The node answers the install call at once and fetches in the
			// background, so the sentence stays through "ready": a line that is
			// gone before it can be read tells nobody anything.
			explain:
				(found.kind === "setting-up" || found.kind === "ready") &&
				explainedId === chosenId,
		};
	}, [
		catalog.loading,
		chosenId,
		disabled,
		entries,
		explainedId,
		justReadyId,
		permission,
		readyIds,
		setups,
	]);

	// Why the bot cannot be saved yet, naming the provider's state. Null when
	// the provider is ready (or none is chosen), so saving waits for Ready.
	const saveBlock = useMemo(() => {
		if (!status || status.kind === "ready") {
			return null;
		}
		const { name } = status;
		switch (status.kind) {
			case "setting-up":
				return tl("{name} is still being set up.", { name });
			case "ask-admin":
				return tl("Ask an admin to add {name}.", { name });
			case "blocked":
				return tl("{name} is blocked by your organization.", { name });
			case "unavailable":
				return tl("{name} is not available on this computer.", { name });
			case "checking":
				return tl("Checking {name}…", { name });
			default:
				return tl("Set up {name} first.", { name });
		}
	}, [status, tl]);

	return {
		pickProvider: pick,
		providerRows: rows,
		providerSaveBlock: saveBlock,
		providerStatus: status,
		setUpProvider: setUpChosen,
	};
}
