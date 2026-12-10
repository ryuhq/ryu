import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import {
	registerDomWithNativeNetworking,
	text,
	until,
} from "../components/settings/unswept-b.test-support.ts";

// Onboarding's node choice: a refused browser open (download, pricing,
// organizations) must show an error toast, and a local fallback that cannot
// activate its node must return to the choice card instead of leaving the
// person on the installing screen forever.
registerDomWithNativeNetworking();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { useOnboardingNodeChoice } = await import(
	"./OnboardingPage.node-choice.ts"
);

type ChoiceInput = Parameters<typeof useOnboardingNodeChoice>[0];
type Choice = ReturnType<typeof useOnboardingNodeChoice>;

let root: ReturnType<typeof createRoot> | null = null;
let choice: Choice | null = null;
let refuseOpen = false;
const phases: string[] = [];
const unreachable: boolean[] = [];

function installBridge(): void {
	Reflect.set(window, "__TAURI_INTERNALS__", {
		invoke: (command: string) => {
			if (command === "get_ryu_status") {
				return Promise.resolve("running");
			}
			if (command === "open_external" && refuseOpen) {
				return Promise.reject(new Error("No browser is available"));
			}
			return Promise.resolve(undefined);
		},
		transformCallback: () => 0,
	});
}

function input(overrides: Partial<ChoiceInput>): ChoiceInput {
	const noop = () => undefined;
	const base = {
		activateOnboardingNode: async (node: unknown) => node,
		beginLocalSetup: async () => undefined,
		cancelledRef: { current: false },
		doneStatusRef: { current: [] },
		entitlement: null,
		goToFeatures: noop,
		hydrateCloudNodes: async () => undefined,
		liveStatusRef: { current: null },
		localChecking: false,
		localReport: { done: noop, status: noop },
		managedBusy: false,
		phase: "choose",
		remoteChecking: false,
		setLocalChecking: noop,
		setLocalError: noop,
		setLocalPercent: noop,
		setLocalUnreachable: (next: boolean) => {
			unreachable.push(next);
		},
		setLoopLine: noop,
		setManagedBusy: noop,
		setMode: noop,
		setPhase: (next: string) => {
			phases.push(next);
		},
		setRemoteChecking: noop,
		setRemoteError: noop,
		showAgentsStep: noop,
		updateNodeToken: async () => undefined,
	};
	return { ...base, ...overrides } as unknown as ChoiceInput;
}

async function mount(props: ChoiceInput): Promise<Choice> {
	function Harness() {
		choice = useOnboardingNodeChoice(props);
		return null;
	}
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				<Toaster />
				<Harness />
			</>
		)
	);
	if (!choice) {
		throw new Error("node choice hook did not mount");
	}
	return choice;
}

beforeEach(() => {
	installBridge();
});

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
	setSystemTime();
	choice = null;
	refuseOpen = false;
	phases.length = 0;
	unreachable.length = 0;
	sileo.clear();
	document.body.replaceChildren();
});

test("a refused download page open shows an error toast", async () => {
	refuseOpen = true;
	const hook = await mount(input({}));
	await act(async () => hook.handleDownloadDesktop());
	await until(
		() => text().includes("Couldn't open this page"),
		"download open failure toast"
	);
	expect(text()).toContain("No browser is available");
});

test("a refused pricing page open for a plan without Ryu Cloud shows an error toast", async () => {
	refuseOpen = true;
	const hook = await mount(input({}));
	await act(async () => hook.handleChooseManaged());
	await until(
		() => text().includes("Couldn't open this page"),
		"pricing open failure toast"
	);
});

test("a local fallback whose node cannot activate returns to the choice card", async () => {
	const hook = await mount(
		input({
			activateOnboardingNode: async () => {
				throw new Error("Ryu could not activate the selected node. Try again.");
			},
			entitlement: { managedInference: true } as ChoiceInput["entitlement"],
			// No managed node registers: jump past the adoption budget so the
			// pick falls back to local after one poll.
			hydrateCloudNodes: async () => {
				setSystemTime(new Date(Date.now() + 10 * 60 * 1000));
			},
		})
	);
	await act(async () => {
		await hook.handleChooseManaged();
	});
	await until(() => phases.at(-1) === "choose", "back on the choice card");

	expect(phases).toContain("installing");
	expect(unreachable.at(-1)).toBe(true);
});
