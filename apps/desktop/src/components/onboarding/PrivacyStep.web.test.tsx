// The onboarding privacy step in the web build (app.ryuhq.com) when no node can
// hold the privacy prefs: no local node is installed and the shared Ryu Cloud
// Core is not the user's node. The step must never strand the user on an error
// panel with a disabled "Get started"; it keeps the choices in the browser and
// hands them to a node once one answers.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ButtonHTMLAttributes, ReactNode } from "react";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
Reflect.set(Element.prototype, "getAnimations", () => []);

interface Deferred<T> {
	promise: Promise<T>;
	reject: (error: Error) => void;
	resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<T>((complete, fail) => {
		resolve = complete;
		reject = fail;
	});
	return { promise, reject, resolve };
}

interface Target {
	token: string | null;
	url: string;
	userJwt: string | null;
}
type PreferenceKey =
	| "product-analytics-enabled"
	| "community-stats-enabled"
	| "crash-reports-enabled"
	| "diagnostics-export-enabled";

const reads: Array<{
	key: PreferenceKey;
	response: Deferred<boolean>;
	target: Target;
}> = [];
const writes: Array<{
	key: PreferenceKey;
	response: Deferred<boolean>;
	target: Target;
	value: boolean;
}> = [];
const analyticsGates: boolean[] = [];
const crashGates: boolean[] = [];
const toastErrors: unknown[] = [];

// The browser has no local node: the store still points at the local fallback.
const localFallback = {
	name: "local",
	url: "http://127.0.0.1:7980",
	token: null,
	userJwt: null,
};

const { act, createElement } = await import("react");

function read(target: Target, key: PreferenceKey) {
	const response = deferred<boolean>();
	reads.push({ target: { ...target }, key, response });
	return response.promise;
}

function write(target: Target, key: PreferenceKey, value: boolean) {
	const response = deferred<boolean>();
	writes.push({ target: { ...target }, key, value, response });
	return response.promise;
}

mock.module("@/src/lib/api/preferences.ts", () => ({
	getProductAnalyticsEnabled: (target: Target) =>
		read(target, "product-analytics-enabled"),
	getCommunityStatsEnabled: (target: Target) =>
		read(target, "community-stats-enabled"),
	getCrashReportsEnabled: (target: Target) =>
		read(target, "crash-reports-enabled"),
	getDiagnosticsExportEnabled: (target: Target) =>
		read(target, "diagnostics-export-enabled"),
	setProductAnalyticsEnabled: (target: Target, value: boolean) =>
		write(target, "product-analytics-enabled", value),
	setCommunityStatsEnabled: (target: Target, value: boolean) =>
		write(target, "community-stats-enabled", value),
	setCrashReportsEnabled: (target: Target, value: boolean) =>
		write(target, "crash-reports-enabled", value),
	setDiagnosticsExportEnabled: (target: Target, value: boolean) =>
		write(target, "diagnostics-export-enabled", value),
}));
mock.module("@/src/lib/analytics.ts", () => ({
	setAnalyticsEnabled: (value: boolean) => analyticsGates.push(value),
}));
mock.module("@/src/lib/crash.ts", () => ({
	setCrashReportingEnabled: (value: boolean) => crashGates.push(value),
}));
mock.module("@/src/hooks/useActiveNode.ts", () => ({
	useActiveNode: () => localFallback,
}));
mock.module("@/lib/auth-client.ts", () => ({
	FRONTEND_URL: "https://ryu.test",
}));
mock.module("@/src/lib/tauri-bridge.ts", () => ({
	openExternal: () => undefined,
}));
mock.module("@/src/components/onboarding/RyuOnboardingPersona.tsx", () => ({
	RyuOnboardingAvatar: () => null,
}));
mock.module("@/src/components/settings/privacy-disclosure-state.ts", () => ({
	acknowledgePrivacyDisclosure: () => undefined,
	PRIVACY_DOCS_PATH: "/docs/privacy",
}));
mock.module("@ryu/blocks/desktop/onboarding", () => ({
	ONBOARDING_CONTENT_DELAY_MS: 0,
}));
mock.module("@ryu/ui/components/button", () => ({
	Button: ({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) => (
		<button {...props}>{children}</button>
	),
}));
mock.module("@ryu/ui/components/page-header", () => ({
	PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
mock.module("@ryu/ui/components/sileo", () => ({
	toast: { error: (message: unknown) => toastErrors.push(message) },
}));
mock.module("@ryu/ui/components/stagger-reveal", () => ({
	StaggerReveal: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
mock.module("@ryu/ui/components/switch", () => ({
	Switch: ({
		checked,
		disabled,
		id,
		"aria-label": label,
		onCheckedChange,
	}: {
		checked: boolean;
		disabled?: boolean;
		id: string;
		"aria-label": string;
		onCheckedChange: (value: boolean) => void;
	}) => (
		<button
			aria-checked={checked}
			aria-label={label}
			disabled={disabled}
			id={id}
			onClick={() => onCheckedChange(!checked)}
			role="switch"
			type="button"
		/>
	),
}));
mock.module("@/src/components/settings/shared/settings-items.tsx", () => ({
	SettingsGroup: ({ children }: { children: ReactNode }) => (
		<div>{children}</div>
	),
	SettingsItem: ({
		actions,
		description,
		title,
	}: {
		actions: ReactNode;
		description: string;
		title: string;
	}) => (
		<div>
			<span>{title}</span>
			{actions}
			<p>{description}</p>
		</div>
	),
}));

const { createRoot } = await import("react-dom/client");
const { PrivacyStep, WEB_PRIVACY_LOAD_TIMEOUT_MS } = await import(
	"./PrivacyStep.tsx"
);
const { BROWSER_PRIVACY_KEYS, PENDING_PRIVACY_KEY, readPendingPrivacyChoices } =
	await import("@/src/lib/browser-privacy-choices.ts");

const roots: ReturnType<typeof createRoot>[] = [];
const containers: HTMLElement[] = [];
const previousSurface = process.env.VITE_RYU_SURFACE;

beforeEach(() => {
	process.env.VITE_RYU_SURFACE = "webapp";
	localStorage.clear();
});

afterEach(async () => {
	for (const root of roots.splice(0).reverse()) {
		await act(async () => root.unmount());
	}
	for (const container of containers.splice(0)) {
		container.remove();
	}
	reads.length = 0;
	writes.length = 0;
	analyticsGates.length = 0;
	crashGates.length = 0;
	toastErrors.length = 0;
	localStorage.clear();
	if (previousSurface === undefined) {
		Reflect.deleteProperty(process.env, "VITE_RYU_SURFACE");
	} else {
		process.env.VITE_RYU_SURFACE = previousSurface;
	}
});

async function mount(onContinue: () => void = () => {}) {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	containers.push(container);
	roots.push(root);
	await act(async () => {
		root.render(createElement(PrivacyStep, { onContinue }));
	});
	return container;
}

async function settle() {
	await act(async () => {
		for (let i = 0; i < 5; i++) {
			await Promise.resolve();
		}
	});
}

async function failReads() {
	await act(async () => {
		for (const call of reads.splice(0)) {
			call.response.reject(new Error("connect ECONNREFUSED 127.0.0.1:7980"));
		}
	});
	await settle();
}

async function resolveReads(values: Record<PreferenceKey, boolean>) {
	await act(async () => {
		for (const call of reads.splice(0)) {
			call.response.resolve(values[call.key]);
		}
	});
	await settle();
}

function getStarted(container: HTMLElement) {
	const button = [...container.querySelectorAll("button")].find(
		(element) =>
			element.textContent === "Get started" ||
			element.textContent === "Finishing…"
	);
	if (!button) {
		throw new Error("Missing Get started");
	}
	return button;
}

function switchFor(container: HTMLElement, id: string) {
	const element = container.querySelector<HTMLButtonElement>(`#${id}`);
	if (!element) {
		throw new Error(`Missing switch ${id}`);
	}
	return element;
}

const SWITCH_IDS = [
	"onboarding-product-analytics",
	"onboarding-community-stats",
	"onboarding-crash-reports",
	"onboarding-diagnostics-export",
];

test("no local node: the step keeps choices in the browser and Get started works", async () => {
	let continued = 0;
	const container = await mount(() => continued++);
	expect(reads.map((call) => call.target.url)).toEqual(
		Array(4).fill(localFallback.url)
	);

	await failReads();

	expect(container.querySelector("[role=alert]")).toBeNull();
	expect(container.textContent).not.toContain("Couldn't load");
	expect(container.textContent).not.toContain("Loading privacy choices");
	expect(getStarted(container).disabled).toBe(false);
	for (const id of SWITCH_IDS) {
		expect(switchFor(container, id).disabled).toBe(false);
	}
	// Consent defaults: three opt-outs on, diagnostics export off.
	expect(
		SWITCH_IDS.map((id) =>
			switchFor(container, id).getAttribute("aria-checked")
		)
	).toEqual(["true", "true", "true", "false"]);

	await act(async () =>
		switchFor(container, "onboarding-product-analytics").click()
	);
	await act(async () =>
		switchFor(container, "onboarding-diagnostics-export").click()
	);

	expect(
		switchFor(container, "onboarding-product-analytics").getAttribute(
			"aria-checked"
		)
	).toBe("false");
	expect(
		switchFor(container, "onboarding-diagnostics-export").getAttribute(
			"aria-checked"
		)
	).toBe("true");
	// The live gate stops at once, nothing is sent to the missing node, and the
	// choices wait in the browser for one.
	expect(analyticsGates.at(-1)).toBe(false);
	expect(writes).toEqual([]);
	expect(toastErrors).toEqual([]);
	expect(localStorage.getItem(BROWSER_PRIVACY_KEYS.analytics)).toBe("false");
	expect(localStorage.getItem(BROWSER_PRIVACY_KEYS.export)).toBe("true");
	expect(readPendingPrivacyChoices()).toEqual({
		analytics: false,
		export: true,
	});

	await act(async () => getStarted(container).click());
	expect(continued).toBe(1);
});

test("Retry is never needed: a reload with no node shows the browser's earlier choices", async () => {
	localStorage.setItem(BROWSER_PRIVACY_KEYS.crashes, "false");
	localStorage.setItem(BROWSER_PRIVACY_KEYS.community, "false");
	const container = await mount();
	await failReads();

	expect(container.querySelector("[role=alert]")).toBeNull();
	expect(
		SWITCH_IDS.map((id) =>
			switchFor(container, id).getAttribute("aria-checked")
		)
	).toEqual(["true", "false", "false", "false"]);
	expect(crashGates.at(-1)).toBe(false);
	expect(getStarted(container).disabled).toBe(false);
});

test(
	"a node that never answers does not hold the step past the load timeout",
	async () => {
		let continued = 0;
		const container = await mount(() => continued++);
		expect(reads).toHaveLength(4);
		expect(getStarted(container).disabled).toBe(true);

		await act(async () => {
			await new Promise((resolve) =>
				setTimeout(resolve, WEB_PRIVACY_LOAD_TIMEOUT_MS + 100)
			);
		});

		expect(container.querySelector("[role=alert]")).toBeNull();
		expect(getStarted(container).disabled).toBe(false);
		await act(async () => getStarted(container).click());
		expect(continued).toBe(1);

		// A late answer from the node cannot take the step back.
		await resolveReads({
			"product-analytics-enabled": false,
			"community-stats-enabled": false,
			"crash-reports-enabled": false,
			"diagnostics-export-enabled": true,
		});
		expect(
			switchFor(container, "onboarding-product-analytics").getAttribute(
				"aria-checked"
			)
		).toBe("true");
		expect(getStarted(container).disabled).toBe(false);
	},
	WEB_PRIVACY_LOAD_TIMEOUT_MS + 5000
);

test("a node that answers later receives the choices kept in the browser", async () => {
	localStorage.setItem(BROWSER_PRIVACY_KEYS.crashes, "false");
	localStorage.setItem(PENDING_PRIVACY_KEY, JSON.stringify({ crashes: false }));
	let continued = 0;
	const container = await mount(() => continued++);
	await resolveReads({
		"product-analytics-enabled": true,
		"community-stats-enabled": true,
		"crash-reports-enabled": true,
		"diagnostics-export-enabled": false,
	});

	expect(writes).toHaveLength(1);
	expect(writes[0]).toMatchObject({
		key: "crash-reports-enabled",
		value: false,
		target: { url: localFallback.url },
	});
	await act(async () => writes[0]?.response.resolve(true));
	await settle();

	expect(readPendingPrivacyChoices()).toEqual({});
	expect(
		switchFor(container, "onboarding-crash-reports").getAttribute(
			"aria-checked"
		)
	).toBe("false");
	expect(crashGates.at(-1)).toBe(false);
	expect(getStarted(container).disabled).toBe(false);
	await act(async () => getStarted(container).click());
	expect(continued).toBe(1);
});

test("a node that stops answering mid-step keeps the choice instead of an error panel", async () => {
	let continued = 0;
	const container = await mount(() => continued++);
	await resolveReads({
		"product-analytics-enabled": true,
		"community-stats-enabled": true,
		"crash-reports-enabled": true,
		"diagnostics-export-enabled": false,
	});

	await act(async () =>
		switchFor(container, "onboarding-community-stats").click()
	);
	expect(writes).toHaveLength(1);
	await act(async () =>
		writes[0]?.response.reject(new Error("connect ECONNREFUSED"))
	);
	await settle();

	expect(container.querySelector("[role=alert]")).toBeNull();
	expect(toastErrors).toEqual([]);
	expect(
		switchFor(container, "onboarding-community-stats").getAttribute(
			"aria-checked"
		)
	).toBe("false");
	expect(readPendingPrivacyChoices()).toEqual({ community: false });
	expect(getStarted(container).disabled).toBe(false);
	await act(async () => getStarted(container).click());
	expect(continued).toBe(1);
});

test("desktop keeps the node as the only store: a failed load still offers Retry", async () => {
	Reflect.deleteProperty(process.env, "VITE_RYU_SURFACE");
	const container = await mount();
	await failReads();

	expect(container.querySelector("[role=alert]")?.textContent).toContain(
		"Couldn't load your privacy choices"
	);
	expect(getStarted(container).disabled).toBe(true);
	expect(readPendingPrivacyChoices()).toEqual({});
});
