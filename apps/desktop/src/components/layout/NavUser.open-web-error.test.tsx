// The account menu's web links (pricing, profile, settings on the web) hand off
// to the browser. When the desktop shell cannot open one, the person sees a
// toast instead of a menu item that does nothing.
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!("document" in globalThis)) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const { act, createElement, Fragment } = await import("react");
const { createRoot } = await import("react-dom/client");

// Real modules are loaded before any is mocked: a factory that imports its own
// path would wait on itself.
const realAuthClient = await import("@/lib/auth-client.ts");
const realSettings = await import("@ryu/settings");
const realAuthContext = await import("@/contexts/auth-context.tsx");
const realStepUp = await import("@/src/components/StepUpDialog.tsx");
const realEntitlement = await import("@/src/contexts/entitlement-context.tsx");
const realCredits = await import("@/src/hooks/useCreditsWallet.ts");
const realOrgBilling = await import("@/src/hooks/useOrgBillingStatus.ts");
const realAvailability = await import("@/src/hooks/useUserAvailability.ts");
const realOrgs = await import("@/src/lib/api/orgs.ts");
const realCompanionAlias = await import(
	"@/src/contributions/use-companion-alias.ts"
);
const realAccountMenu = await import("./nav-user-account-menu.tsx");

// Only the hooks the account menu reads are replaced; every module keeps its
// other exports so unrelated importers still resolve.
mock.module("@/lib/auth-client.ts", () => ({
	...realAuthClient,
	useSession: () => ({
		data: {
			user: { id: "user-1", name: "Ada", email: "ada@example.test", image: null },
		},
		isPending: false,
	}),
}));
mock.module("@ryu/settings", () => ({
	...realSettings,
	useSubscription: () => ({
		hasProSubscription: false,
		isTrialing: false,
		daysLeftInTrial: null,
		isLifetime: false,
		lifetime: null,
		planInterval: null,
		isLoading: false,
	}),
}));
mock.module("@/contexts/auth-context.tsx", () => ({
	...realAuthContext,
	useAuthContext: () => ({ handleSignOut: () => undefined }),
}));
mock.module("@/src/components/StepUpDialog.tsx", () => ({
	...realStepUp,
	useStepUp: () => ({
		guard: async (_scope: string, run: () => unknown) => run(),
	}),
}));
mock.module("@/src/contexts/entitlement-context.tsx", () => ({
	...realEntitlement,
	useEntitlementContext: () => ({ verdict: null }),
}));
mock.module("@/src/hooks/useCreditsWallet.ts", () => ({
	...realCredits,
	useCreditsWallet: () => ({
		wallet: null,
		entitlement: null,
		loading: false,
		error: null,
	}),
}));
mock.module("@/src/hooks/useOrgBillingStatus.ts", () => ({
	...realOrgBilling,
	useOrgBillingStatus: () => ({
		billing: null,
		organization: null,
		plan: null,
	}),
}));
mock.module("@/src/hooks/useUserAvailability.ts", () => ({
	...realAvailability,
	useUserAvailability: () => ({
		availability: "online",
		setAvailability: () => undefined,
	}),
}));
mock.module("@/src/lib/api/orgs.ts", () => ({
	...realOrgs,
	useActiveOrgId: () => null,
}));
mock.module("@/src/contributions/use-companion-alias.ts", () => ({
	...realCompanionAlias,
	useCompanionAlias: () => null,
}));
// The menu content becomes one button that asks NavUser to open a web page;
// the hand-off and its error handling are NavUser's own.
mock.module("./nav-user-account-menu.tsx", () => ({
	...realAccountMenu,
	NavUserAccountMenuContent: ({
		openWeb,
	}: {
		openWeb: (path: string) => void;
	}) =>
		createElement(
			"button",
			{ onClick: () => openWeb("/pricing"), type: "button" },
			"Open pricing"
		),
}));

const { NavUser } = await import("./NavUser.tsx");
const { useAppStore } = await import("../../store/useAppStore.ts");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	useAppStore.setState({ isAuthenticated: true, oidcUser: null });
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	sileo.clear();
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});

async function until(check: () => boolean) {
	for (let i = 0; i < 250; i++) {
		if (check()) {
			return;
		}
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 8));
		});
	}
	throw new Error("Timed out waiting for the condition");
}

test("a web page the shell cannot open is reported in a toast", async () => {
	await act(async () => {
		root.render(
			createElement(
				Fragment,
				null,
				createElement(Toaster),
				createElement(NavUser, { presentation: "menubar" })
			)
		);
	});
	const item = () =>
		[...container.querySelectorAll("button")].find(
			(button) => button.textContent?.trim() === "Open pricing"
		);
	await until(() => item() !== undefined);
	// The shell is present but refuses the hand-off.
	Reflect.set(window, "__TAURI_INTERNALS__", {
		invoke: () => Promise.reject(new Error("No default browser")),
		transformCallback: () => 0,
	});
	await act(async () => item()?.click());
	await until(() =>
		(document.body.textContent ?? "").includes("Couldn't open the link")
	);
	expect(document.body.textContent).toContain("No default browser");
});
