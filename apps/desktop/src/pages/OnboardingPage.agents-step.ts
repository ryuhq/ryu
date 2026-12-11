import { translate as tl } from "@ryu/i18n/lite";
import { useCallback } from "react";
import { toTarget } from "@/src/lib/api/client.ts";
import { installAndLaunchIsland } from "@/src/lib/api/island.ts";
import { setFeatureEnabled, TOGGLEABLE_FEATURES } from "@/src/lib/features.ts";
import { ISLAND_ENABLED } from "@/src/lib/island-availability.ts";
import type { Node } from "@/src/store/useNodeStore.ts";
import { detectOnboardingAgents } from "./OnboardingPage.agents.tsx";
import type { useOnboardingLocalProgress } from "./OnboardingPage.local-progress.ts";
import {
	refreshLocalNode,
	STAGE_AGENTS,
	waitForLocalStack,
} from "./OnboardingPage.local-stack.ts";
import type { useOnboardingNodeSetup } from "./OnboardingPage.node-setup.ts";
import type { useOnboardingPhase } from "./OnboardingPage.phase.ts";
import type { useOnboardingProfileFlow } from "./OnboardingPage.profile.ts";
import type { useOnboardingSetupState } from "./OnboardingPage.setup-state.ts";
import type { useOnboardingFlowState } from "./OnboardingPage.state.ts";

type OnboardingAgentsStepInput = Pick<
	ReturnType<typeof useOnboardingFlowState>,
	"cancelledRef" | "setAgentsNode"
> &
	Pick<
		ReturnType<typeof useOnboardingSetupState>,
		"featureIndex" | "setFeatureIndex"
	> &
	Pick<ReturnType<typeof useOnboardingNodeSetup>, "goToNodeDefaults"> &
	Pick<ReturnType<typeof useOnboardingProfileFlow>, "goToMic"> &
	Pick<ReturnType<typeof useOnboardingLocalProgress>, "localReport"> &
	Pick<ReturnType<typeof useOnboardingPhase>, "setPhase">;

/** The feature wizard and the silent agent detection of the local path. */
export function useOnboardingAgentsStep({
	cancelledRef,
	featureIndex,
	goToMic,
	goToNodeDefaults,
	localReport,
	setAgentsNode,
	setFeatureIndex,
	setPhase,
}: OnboardingAgentsStepInput) {
	// Apply the choice for the feature on screen (a disabled feature hides its
	// sidebar section), then advance to the next feature or on to the mic step.
	// Reads `featureIndex` from the render closure, so it's always the live step.
	const applyFeatureChoice = (enabled: boolean) => {
		const feature = TOGGLEABLE_FEATURES[featureIndex];
		if (feature) {
			setFeatureEnabled(feature.key, enabled);
		}
		const next = featureIndex + 1;
		if (next >= TOGGLEABLE_FEATURES.length) {
			goToMic();
		} else {
			setFeatureIndex(next);
		}
	};
	// Detection is over, whatever it answered. First setup uses the built-in
	// agent and asks nothing about other agents: a bot's provider is chosen, and
	// added, in the bot editor. `node` is the node the next steps talk to.
	const continueAfterDetection = useCallback((node: Node) => {
		setAgentsNode(node);
		// Offer to migrate an existing OpenClaw / Hermes / OpenBot / Muse / Dots
		// agent before the first project, so it can start from it.
		setPhase("migrate");
	}, []);
	// Resumed personalization hands off to the optional first project. New setups
	// keep the built-in agent and proceed to the node defaults.
	const continueToFirstProject = useCallback(() => {
		setPhase("first-project");
	}, []);
	const continueToNodeDefaults = useCallback(() => {
		goToNodeDefaults();
	}, [goToNodeDefaults]);
	// The local (bring-your-own-keys) path: wait for the local stack, then look
	// for agent CLIs once and move on. It takes no node argument any more: the
	// caller's node object predates Core's first boot (and therefore its minted
	// token), so the node is resolved HERE, after the boot, and again per leg.
	const beginLocalSetup = useCallback(async () => {
		setPhase("installing");
		const node = await refreshLocalNode();
		if (cancelledRef.current) {
			return;
		}
		// Best-effort: get the Island companion installed + launched during
		// onboarding so it's ready by first chat. Fire-and-forget (no `await`) and
		// non-fatal, it must never block or fail onboarding, and dev is a no-op.
		// Skipped entirely while the ISLAND_ENABLED release gate is off.
		if (ISLAND_ENABLED) {
			installAndLaunchIsland().catch(() => undefined);
		}
		await waitForLocalStack(node, () => cancelledRef.current, localReport, tl);
		if (cancelledRef.current) {
			return;
		}

		localReport.status(tl("Looking for agents on your system…"), STAGE_AGENTS);
		// Re-resolve once more: `waitForLocalStack` can run for 45s, and on a first
		// run the token may only have appeared inside that window.
		const detectNode = await refreshLocalNode();
		// Silent: a failed lookup shows no notice and changes no step.
		await detectOnboardingAgents(toTarget(detectNode));
		localReport.status(null);
		if (cancelledRef.current) {
			return;
		}
		continueAfterDetection(detectNode);
	}, [localReport, continueAfterDetection]);
	return {
		applyFeatureChoice,
		beginLocalSetup,
		continueAfterDetection,
		continueToFirstProject,
		continueToNodeDefaults,
	};
}
