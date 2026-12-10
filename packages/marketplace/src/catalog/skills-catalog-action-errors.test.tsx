// A skill's add, "Use with agents" and enable/disable used to end in
// `.catch(() => undefined)`, so a refused request left the person with no sign
// that nothing happened. Each now raises an error toast with the reason.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { CatalogHost, CatalogInstall } from "./host.tsx";
import type { SkillCard, SkillDetail, SkillsCatalogState } from "./types.ts";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
Reflect.set(Element.prototype, "getAnimations", () => []);

const { CatalogHostProvider } = await import("./host.tsx");
const { default: SkillsCatalogSection } = await import(
	"./skills-catalog-section.tsx"
);
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");

const MOCK_INSTALL: CatalogInstall = {
	InstallButton: ({ children, onClick }) => (
		<button onClick={onClick} type="button">
			{children}
		</button>
	),
};

function card(installed: boolean): SkillCard {
	return {
		id: "test-skill",
		installed,
		installs: 1,
		name: "Test skill",
		slug: "test-skill",
		source: "ryu",
	};
}

function detail(installed: boolean): SkillDetail {
	return {
		card: card(installed),
		description: "A skill used by this test.",
		files: [],
		metadata: {
			firstSeen: null,
			githubCreatedAt: null,
			githubPushedAt: null,
			githubStars: null,
			githubUpdatedAt: null,
			installs: null,
			repositoryUrl: null,
			securityAudits: [],
		},
		readme: null,
		url: "https://example.com/test-skill",
	};
}

function usePersistedToggle(
	_key: string,
	defaultValue: boolean
): [boolean, (value: boolean) => void] {
	return [defaultValue, () => undefined];
}

const refused = () => Promise.reject(new Error("Core refused the request"));

function state(overrides: Partial<SkillsCatalogState>): SkillsCatalogState {
	return {
		activeSource: "skills-sh",
		addingMarketplace: false,
		addMarketplace: async () => undefined,
		detail: detail(true),
		detailError: null,
		detailLoading: false,
		enabledByKey: { "test-skill": true },
		error: null,
		fetchNextPage: () => undefined,
		hasNextPage: false,
		install: async () => undefined,
		installedOnly: false,
		installing: null,
		loading: false,
		org: "",
		query: "",
		removeMarketplace: async () => undefined,
		reorderMarketplace: async () => undefined,
		select: () => undefined,
		selectedId: "test-skill",
		selectingSource: false,
		selectSource: () => undefined,
		setInstalledOnly: () => undefined,
		setOrg: () => undefined,
		setQuery: () => undefined,
		setSkillEnabled: async () => undefined,
		setSort: () => undefined,
		skills: [card(true)],
		sort: "popular",
		sources: [{ builtin: true, displayName: "skills.sh", id: "skills-sh" }],
		togglingSkill: null,
		...overrides,
	};
}

function host(
	catalog: SkillsCatalogState,
	distributeSkill?: (skillId: string) => Promise<void>
): CatalogHost {
	return {
		distributeSkill,
		install: MOCK_INSTALL,
		Markdown: ({ content }) => <div>{content}</div>,
		openExternal: () => undefined,
		renderAffordance: () => null,
		useAppsCatalog: () => {
			throw new Error("unused");
		},
		useSkillsCatalog: () => catalog,
		useModelCatalog: () => {
			throw new Error("unused");
		},
		useActiveNode: () => ({ token: null, url: "" }),
		usePersistedToggle,
		installSidecar: async () => undefined,
		estimateLlmfit: async () => ({
			fit_level: null,
			installed: false,
			matched: false,
			min_vram_gb: null,
			path: null,
			tps: null,
		}),
		useInstalledModels: () => [],
		ActiveModelControl: () => null,
		fitStyle: () => ({ className: "", dot: "" }),
	};
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => {
		sileo.clear();
		root.unmount();
		await Promise.resolve();
	});
	container.remove();
	document.body.replaceChildren();
});

async function render(
	catalog: SkillsCatalogState,
	distributeSkill?: (skillId: string) => Promise<void>
) {
	await act(async () => {
		root.render(
			<>
				<CatalogHostProvider host={host(catalog, distributeSkill)}>
					<SkillsCatalogSection />
				</CatalogHostProvider>
				<Toaster />
			</>
		);
		await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
	});
}

async function waitFor(find: () => Element | undefined, what: string) {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		const found = find();
		if (found) {
			return found;
		}
		await act(async () => {
			await new Promise<void>((resolve) => window.setTimeout(resolve, 5));
		});
	}
	throw new Error(`Missing ${what}`);
}

async function click(element: Element) {
	await act(async () => {
		(element as HTMLElement).click();
		await Promise.resolve();
	});
}

function button(name: string): HTMLButtonElement | undefined {
	return Array.from(document.querySelectorAll("button")).find(
		(candidate) =>
			candidate.textContent?.trim() === name ||
			candidate.getAttribute("aria-label") === name
	);
}

/** Waits for an error toast with `title` and the refusal's own reason. */
async function expectToast(title: string) {
	for (const text of [title, "Core refused the request"]) {
		await waitFor(
			() =>
				document.body.textContent?.includes(text) ? document.body : undefined,
			`toast text "${text}"`
		);
	}
	expect(document.body.textContent).toContain(title);
}

describe("skills catalog actions report their failures", () => {
	test("a refused Add shows an error toast with the reason", async () => {
		await render(
			state({ detail: detail(false), install: refused, skills: [card(false)] })
		);

		await click(await waitFor(() => button("Add skill"), "Add skill"));

		await expectToast("Couldn't add this skill.");
	});

	test("a refused Use with agents shows an error toast with the reason", async () => {
		await render(state({}), refused);

		await click(
			await waitFor(() => button("Use with agents"), "Use with agents")
		);

		await expectToast("Couldn't use this skill with agents.");
	});

	test("a refused disable from the detail switch shows an error toast", async () => {
		await render(state({ setSkillEnabled: refused }));

		await click(
			await waitFor(
				() =>
					document.querySelector('[role="switch"][aria-label="Disable skill"]') ??
					undefined,
				"enable switch"
			)
		);

		await expectToast("Couldn't disable this skill.");
	});

	test("a refused disable from a list card's menu shows an error toast", async () => {
		await render(
			state({ detail: null, selectedId: null, setSkillEnabled: refused })
		);

		await click(await waitFor(() => button("Manage"), "Manage"));
		await click(
			await waitFor(
				() =>
					Array.from(document.querySelectorAll('[role="menuitem"]')).find(
						(item) => item.textContent?.trim() === "Disable"
					),
				"Disable menu item"
			)
		);

		await expectToast("Couldn't disable this skill.");
	});
});
