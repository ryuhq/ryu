import { afterEach, expect, mock, test } from "bun:test";
import {
	button,
	click,
	installNativeBridge,
	registerDomWithNativeNetworking,
	text,
	until,
} from "../components/settings/unswept-b.test-support.ts";

// Onboarding's Telegram step offers "Log in with Telegram", which hands the
// hosted-bot login page to the native shell. A refused open must show an
// error toast instead of doing nothing.
registerDomWithNativeNetworking();

// The real step also mounts the managed-bot panel and its Core reads; only
// the login hand-off is under test, so the step is a single button here.
mock.module("@/src/components/onboarding/TelegramOnboardingStep.tsx", () => ({
	TelegramOnboardingStep: ({
		onUseTelegramLogin,
	}: {
		onUseTelegramLogin: () => void;
	}) => (
		<button onClick={onUseTelegramLogin} type="button">
			Log in with Telegram
		</button>
	),
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { renderOnboardingSetupPhase } = await import(
	"./OnboardingPage.render-setup.tsx"
);

type SetupScope = Parameters<typeof renderOnboardingSetupPhase>[0];

let root: ReturnType<typeof createRoot> | null = null;
let bridge: ReturnType<typeof installNativeBridge> | null = null;

function telegramScope(): SetupScope {
	const noop = () => undefined;
	return {
		channelConfigs: [],
		configuredProviderIds: [],
		continueAfterNode: noop,
		coreFailed: false,
		getActiveNode: () => ({
			name: "local",
			token: "node-token",
			url: "http://127.0.0.1:7980",
		}),
		loadProviderCatalog: async () => undefined,
		paidPlan: false,
		phase: "telegram",
	} as unknown as SetupScope;
}

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	bridge?.uninstall();
	bridge = null;
	sileo.clear();
	document.body.replaceChildren();
});

test("a refused Telegram login open shows an error toast", async () => {
	const native = installNativeBridge();
	bridge = native;
	native.failWith("No browser is available");
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				<Toaster />
				{renderOnboardingSetupPhase(telegramScope())}
			</>
		)
	);
	await until(
		() => text().includes("Log in with Telegram"),
		"telegram step loaded"
	);

	await click(button("Log in with Telegram"));
	await until(
		() => text().includes("Couldn't open this page"),
		"telegram open failure toast"
	);
	expect(text()).toContain("No browser is available");
	expect(native.calls.map((call) => call.command)).toContain("open_external");
});
