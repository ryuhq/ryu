import { useCallback } from "react";
import { sileo } from "sileo";
import { openExternal } from "@/lib/tauri-bridge.ts";
import type { OnboardingThreadGroup } from "@/src/components/onboarding/OnboardingSetupStep.tsx";
import { listAgentThreads } from "@/src/lib/api/agent-threads.ts";
import { listChannels } from "@/src/lib/api/channels.ts";
import { type ApiTarget, toTarget } from "@/src/lib/api/client.ts";
import {
	type ComposioToolkit,
	fetchComposioConnectionStatus,
	fetchComposioConnections,
	fetchComposioStatus,
	fetchComposioToolkits,
	initiateComposioConnection,
} from "@/src/lib/api/composio.ts";
import {
	fetchGatewayOnboardingAccess,
	fetchProfileAvailability,
} from "@/src/lib/api/onboarding-profile.ts";
import { getActiveOrgId, listOrgs, setActiveOrg } from "@/src/lib/api/orgs.ts";
import { configureProvider, fetchPiCatalog } from "@/src/lib/api/pi-config.ts";
import {
	defaultCloudAgentSelection,
	setLaneAgentSelection,
} from "@/src/lib/api/preferences.ts";
import type { ConnectionAccessLevel } from "@/src/lib/connection-permissions.ts";
import { reportError } from "@/src/lib/crash.ts";
import { sleep } from "./OnboardingPage.local-stack.ts";
import type { useOnboardingPhase } from "./OnboardingPage.phase.ts";
import type { useOnboardingSetupState } from "./OnboardingPage.setup-state.ts";
import type { useOnboardingFlowState } from "./OnboardingPage.state.ts";

type OnboardingWorkspaceInput = Pick<
	ReturnType<typeof useOnboardingFlowState>,
	| "allowedAgentIds"
	| "cloudSelection"
	| "foundAgents"
	| "localSelection"
	| "setCloudSelection"
	| "setLaneSaveError"
	| "setSubmitting"
	| "submitting"
	| "suggestedAgents"
> &
	Pick<
		ReturnType<typeof useOnboardingSetupState>,
		| "connectingToolkit"
		| "entitlementStateRef"
		| "paidPlan"
		| "providerBusyId"
		| "selectedOrganizationId"
		| "setChannelConfigs"
		| "setConfiguredProviderIds"
		| "setConnectingToolkit"
		| "setConnections"
		| "setConnectionsCheckFailed"
		| "setGatewayAccess"
		| "setGatewaySetupAllowed"
		| "setOrganizations"
		| "setPiProviders"
		| "setProfileAlreadyBuilt"
		| "setProviderBusyId"
		| "setSelectedOrganizationId"
		| "setThreadGroups"
		| "setToolkits"
		| "waitForPaidPlan"
	> &
	Pick<
		ReturnType<typeof useOnboardingPhase>,
		"getActiveNode" | "nodeOnboardingPending" | "setPhase"
	>;

/** Organization, providers, connections, and lane defaults. */
export function useOnboardingWorkspace({
	allowedAgentIds,
	cloudSelection,
	connectingToolkit,
	entitlementStateRef,
	foundAgents,
	getActiveNode,
	localSelection,
	nodeOnboardingPending,
	paidPlan,
	providerBusyId,
	selectedOrganizationId,
	setChannelConfigs,
	setCloudSelection,
	setConfiguredProviderIds,
	setConnectingToolkit,
	setConnections,
	setConnectionsCheckFailed,
	setGatewayAccess,
	setGatewaySetupAllowed,
	setLaneSaveError,
	setOrganizations,
	setPhase,
	setPiProviders,
	setProfileAlreadyBuilt,
	setProviderBusyId,
	setSelectedOrganizationId,
	setSubmitting,
	setThreadGroups,
	setToolkits,
	submitting,
	suggestedAgents,
	waitForPaidPlan,
}: OnboardingWorkspaceInput) {
	const loadProviderCatalog = useCallback(async (target: ApiTarget) => {
		try {
			const catalog = await fetchPiCatalog(target);
			setPiProviders(catalog.providers);
			setConfiguredProviderIds(
				catalog.providers
					.filter((provider) => provider.configured)
					.map((provider) => provider.id)
			);
		} catch (error) {
			// An empty list keeps the step usable, but it reads as "no providers",
			// so the failed read is reported instead of vanishing.
			reportError(error, { tags: { area: "onboarding-providers" } });
			setPiProviders([]);
			setConfiguredProviderIds([]);
		}
	}, []);
	const loadOnboardingConnections = useCallback(async (target: ApiTarget) => {
		const composio = await fetchComposioStatus(target).catch(() => null);
		if (!composio?.configured) {
			setToolkits([]);
			setConnections([]);
			// An unreadable status is not "connections are off": say the check
			// failed, so onboarding does not start a duplicate connection.
			setConnectionsCheckFailed(composio === null);
			return;
		}
		const [loadedToolkits, loadedConnections] = await Promise.all([
			fetchComposioToolkits(target).catch((error: unknown) => {
				// An empty app list reads as "nothing to connect"; report the read.
				reportError(error, { tags: { area: "onboarding-toolkits" } });
				return [];
			}),
			fetchComposioConnections(target).catch(() => null),
		]);
		setToolkits(loadedToolkits);
		setConnections(loadedConnections ?? []);
		setConnectionsCheckFailed(loadedConnections === null);
	}, []);
	const loadOrganizationSetup = useCallback(async () => {
		setSubmitting(true);
		setConnectionsCheckFailed(false);
		setProfileAlreadyBuilt(null);
		const activeNode = getActiveNode();
		const target = toTarget(activeNode);
		// Documented fallback: without an answer, gateway setup is offered on a
		// self-hosted node and skipped on a managed one.
		const access = await fetchGatewayOnboardingAccess(target).catch(() => null);
		setGatewayAccess(access);
		const allowed = access?.allowed ?? !activeNode.managed;
		setGatewaySetupAllowed(allowed);
		if (!allowed) {
			setSubmitting(false);
			setPhase("cloud-default");
			return;
		}
		// null is the visible "could not verify" state of the Telegram and
		// profile steps, which then create nothing.
		const [existingChannels, profileAvailability] = await Promise.all([
			listChannels().catch(() => null),
			fetchProfileAvailability(target).catch(() => null),
		]);
		setChannelConfigs(existingChannels);
		setProfileAlreadyBuilt(profileAvailability?.completed ?? null);
		const paid = await waitForPaidPlan();
		// Without the list, onboarding continues on the session's current
		// organization instead of offering a choice.
		const listed = await listOrgs().catch(() => []);
		const active = await getActiveOrgId().catch(() => null);
		const normalized = listed.map((organization) => ({
			id: organization.id,
			isPersonal: organization.isPersonal,
			logo: organization.logo,
			name: organization.name,
			role: organization.role,
			slug: organization.slug,
		}));
		setOrganizations(normalized);
		const selected =
			(active && normalized.some((organization) => organization.id === active)
				? active
				: normalized[0]?.id) ?? null;
		setSelectedOrganizationId(selected);
		if (normalized.length > 1) {
			setSubmitting(false);
			setPhase("organization");
			return;
		}
		if (selected) {
			// Picking the only organization is a convenience; on failure the
			// session simply keeps its current organization.
			await setActiveOrg(selected).catch(() => undefined);
		}
		await loadProviderCatalog(target);
		await loadOnboardingConnections(target);
		if (paid) {
			setCloudSelection((current) =>
				current.agent_id || current.model
					? current
					: defaultCloudAgentSelection(true)
			);
			setSubmitting(false);
			setPhase("cloud-default");
		} else {
			setSubmitting(false);
			setPhase(nodeOnboardingPending ? "safety" : "guidance");
		}
	}, [
		getActiveNode,
		loadOnboardingConnections,
		loadProviderCatalog,
		nodeOnboardingPending,
		waitForPaidPlan,
	]);
	const continueLocalDefault = useCallback(async () => {
		if (submitting) {
			return;
		}
		setSubmitting(true);
		const target = toTarget(getActiveNode());
		setLaneSaveError(null);
		const saved = await setLaneAgentSelection(
			target,
			"local",
			localSelection
		).catch(() => false);
		setSubmitting(false);
		if (!saved) {
			setLaneSaveError("Could not save your local default. Try again.");
			return;
		}
		await loadOrganizationSetup();
	}, [getActiveNode, loadOrganizationSetup, localSelection, submitting]);
	const continueOrganization = useCallback(async () => {
		if (submitting || !selectedOrganizationId) {
			return;
		}
		setSubmitting(true);
		const paid = await waitForPaidPlan();
		const switched = await setActiveOrg(selectedOrganizationId).then(
			() => true,
			(error: unknown) => {
				sileo.error({
					title: "Could not switch to that organization.",
					description: error instanceof Error ? error.message : undefined,
				});
				return false;
			}
		);
		if (!switched) {
			setSubmitting(false);
			return;
		}
		const target = toTarget(getActiveNode());
		const access = await fetchGatewayOnboardingAccess(target).catch(() => null);
		setGatewayAccess(access);
		setGatewaySetupAllowed(access?.allowed ?? !getActiveNode().managed);
		// null is the profile step's visible "could not verify" state.
		const profileAvailability = await fetchProfileAvailability(target).catch(
			() => null
		);
		setProfileAlreadyBuilt(profileAvailability?.completed ?? null);
		await loadProviderCatalog(target);
		await loadOnboardingConnections(target);
		if (paid) {
			setCloudSelection((current) =>
				current.agent_id || current.model
					? current
					: defaultCloudAgentSelection(true)
			);
			setPhase("cloud-default");
		} else {
			setPhase(nodeOnboardingPending ? "safety" : "guidance");
		}
		setSubmitting(false);
	}, [
		getActiveNode,
		loadOnboardingConnections,
		loadProviderCatalog,
		selectedOrganizationId,
		nodeOnboardingPending,
		submitting,
		waitForPaidPlan,
	]);
	const continueProviders = useCallback(() => {
		if (submitting) {
			return;
		}
		setPhase("cloud-default");
	}, [submitting]);
	const configureOnboardingProvider = useCallback(
		(providerId: string, apiKey: string) => {
			if (providerBusyId) {
				return;
			}
			setProviderBusyId(providerId);
			const target = toTarget(getActiveNode());
			configureProvider(target, { apiKey, provider: providerId })
				.then((catalog) => {
					setPiProviders(catalog.providers);
					setConfiguredProviderIds(
						catalog.providers
							.filter((provider) => provider.configured)
							.map((provider) => provider.id)
					);
				})
				.catch((error: unknown) => {
					sileo.error({
						title: "Could not connect this provider.",
						description: error instanceof Error ? error.message : undefined,
					});
				})
				.finally(() => setProviderBusyId(null));
		},
		[getActiveNode, providerBusyId]
	);
	const connectOnboardingToolkit = useCallback(
		async (toolkit: ComposioToolkit, accessLevel: ConnectionAccessLevel) => {
			if (connectingToolkit) {
				return;
			}
			setConnectingToolkit(toolkit.slug);
			const target = toTarget(getActiveNode());
			try {
				const result = await initiateComposioConnection(
					target,
					toolkit.slug,
					accessLevel
				);
				if (result.redirectUrl) {
					await openExternal(result.redirectUrl);
				}
				await sleep(1800);
				// Still pending or unreadable: the next connections load picks it up.
				const connection = await fetchComposioConnectionStatus(
					target,
					result.connectionId
				).catch(() => null);
				if (connection) {
					setConnections((current) => [
						...current.filter((item) => item.id !== connection.id),
						connection,
					]);
				}
			} catch (error) {
				sileo.error({
					title:
						error instanceof Error
							? error.message
							: "Could not start the connection.",
				});
				throw error;
			} finally {
				setConnectingToolkit(null);
			}
		},
		[connectingToolkit, getActiveNode]
	);
	const scanOnboardingThreads = useCallback(async () => {
		setSubmitting(true);
		const target = toTarget(getActiveNode());
		const names = new Map<string, string>();
		for (const agent of [...foundAgents, ...suggestedAgents]) {
			names.set(agent.id, agent.name);
		}
		const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
		const groups: OnboardingThreadGroup[] = [];
		for (const agentId of allowedAgentIds.filter((id) => id !== "ryu")) {
			// Left out of the import offer only; its threads stay importable later.
			const result = await listAgentThreads(target, agentId).catch(() => null);
			if (!result?.supported) {
				continue;
			}
			const recent = result.threads.filter(
				(thread) => thread.updatedAt >= cutoff
			);
			if (recent.length > 0) {
				groups.push({
					agentId,
					agentName: names.get(agentId) ?? agentId,
					threads: recent,
				});
			}
		}
		setThreadGroups(groups);
		setSubmitting(false);
		setPhase("imports");
	}, [allowedAgentIds, foundAgents, getActiveNode, suggestedAgents]);
	const continueConnections = useCallback(() => {
		if (submitting) {
			return;
		}
		if (
			entitlementStateRef.current.paid &&
			!cloudSelection.agent_id &&
			!cloudSelection.model
		) {
			setCloudSelection(defaultCloudAgentSelection(true));
		}
		setPhase("cloud-default");
	}, [cloudSelection, paidPlan, submitting]);
	const continueCloudDefault = useCallback(async () => {
		if (submitting) {
			return;
		}
		setSubmitting(true);
		const target = toTarget(getActiveNode());
		setLaneSaveError(null);
		const saved = await setLaneAgentSelection(
			target,
			"cloud",
			cloudSelection
		).catch(() => false);
		setSubmitting(false);
		if (!saved) {
			setLaneSaveError("Could not save your cloud default. Try again.");
			return;
		}
		setPhase(nodeOnboardingPending ? "safety" : "guidance");
	}, [cloudSelection, getActiveNode, nodeOnboardingPending, submitting]);
	return {
		configureOnboardingProvider,
		connectOnboardingToolkit,
		continueCloudDefault,
		continueConnections,
		continueLocalDefault,
		continueOrganization,
		continueProviders,
		loadProviderCatalog,
		scanOnboardingThreads,
	};
}
