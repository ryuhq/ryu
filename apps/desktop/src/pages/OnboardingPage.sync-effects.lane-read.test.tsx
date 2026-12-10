import { afterEach, expect, test } from "bun:test";
import {
	registerDomWithNativeNetworking,
	until,
} from "../components/settings/unswept-b.test-support.ts";

// Onboarding resumed on a lane-default step reads the saved defaults first,
// because saving the empty selection would replace them. When that read
// fails, the step must say so instead of quietly showing an empty default.
registerDomWithNativeNetworking();

const { act, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useOnboardingSyncEffects } = await import(
	"./OnboardingPage.sync-effects.ts"
);

const realFetch = globalThis.fetch;
const noop = () => undefined;
let root: ReturnType<typeof createRoot> | null = null;
const laneErrors: (string | null)[] = [];
const submitting: boolean[] = [];

function Harness() {
	const liveStatusRef = useRef<string | null>(null);
	const lastExternalNodeState = useRef(null);
	const phaseRef = useRef("cloud-default");
	useOnboardingSyncEffects({
		getActiveNode: () => ({
			name: "local",
			token: "node-token",
			url: "http://127.0.0.1:7980",
		}),
		initialNodeOnboardingState: null,
		lastExternalNodeState,
		liveStatusRef,
		nodeOnboardingPending: false,
		nodeOnboardingStateAvailable: false,
		phaseRef,
		reportDone: noop,
		setCloudSelection: noop,
		setCompanyContext: noop,
		setCompanyKnowledgeEnabled: noop,
		setLaneSaveError: (message: string | null) => {
			laneErrors.push(message);
		},
		setLocalSelection: noop,
		setNodeOnboardingState: noop,
		setNodeSetupError: noop,
		setNodeSetupKind: noop,
		setSubmitting: (next: boolean) => {
			submitting.push(next);
		},
		setUserPersonalization: noop,
		updateLocalPercent: noop,
	} as unknown as Parameters<typeof useOnboardingSyncEffects>[0]);
	return null;
}

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	globalThis.fetch = realFetch;
	window.fetch = realFetch;
	laneErrors.length = 0;
	submitting.length = 0;
	document.body.replaceChildren();
});

test("a failed saved-default read on a resumed lane step shows the lane error", async () => {
	globalThis.fetch = (async () =>
		Response.json(
			{ error: "Core is unavailable" },
			{ status: 500 }
		)) as unknown as typeof fetch;
	window.fetch = globalThis.fetch;
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () => root?.render(<Harness />));

	await until(() => submitting.at(-1) === false, "lane read settled");
	expect(laneErrors).toContain(
		"Couldn't read your saved default. Saving now may replace it."
	);
});
