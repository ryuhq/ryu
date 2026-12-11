// The Permissions tab and the Model tab of the agent editor.
//
// The desktop editor always merges the model and engine picker into the
// instructions composer (`agentSetupComposer`). Before the Permissions tab that
// hid the whole model panel, and with it the only mount of the agent's access
// picker, its sign-in and sessions, the budget and the routing. These tests pin
// where each of those renders now, and that nothing is offered twice.

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	AgentSettingsForm,
	type AgentSettingsFormProps,
} from "./agent-edit.tsx";
import { hasAgentModelDetails } from "./agent-edit-model-panel.tsx";
import { hasAgentPermissions } from "./agent-edit-permissions-panel.tsx";
import {
	AGENT_ACCESS_SETTING_ID,
	AGENT_MODEL_PICKER_SETTING_IDS,
	AGENT_SETTINGS_ENTRIES,
	searchAgentSettings,
} from "./agent-settings-search.ts";

function baseProps(
	overrides: Partial<AgentSettingsFormProps> = {}
): AgentSettingsFormProps {
	return {
		acpCommand: "",
		chatModel: "acp:ryu",
		composioActions: [],
		composioConfigured: false,
		composioToolkit: null,
		composioToolkitItems: [],
		composioTriggers: [],
		connectedAccountId: "",
		customCron: "",
		customTone: "",
		dailyTime: "09:00",
		engineOptions: [{ id: "acp:ryu", label: "Ryu" }],
		isBuiltIn: false,
		isLocked: false,
		isNew: false,
		memoryReadLevels: new Set(),
		memorySpaceIds: new Set(),
		memoryWriteEnabled: false,
		name: "Support desk",
		personaDisplayName: "",
		rules: [],
		schedulePhrase: "daily",
		selectedComposio: new Set(),
		selectedSkills: new Set(),
		selectedTools: new Set(),
		skills: [],
		spaces: [],
		systemPrompt: "Triage support requests and ask before making changes.",
		tone: "neutral",
		toneOptions: [{ label: "Neutral", value: "neutral" }],
		tools: [],
		triggerError: null,
		triggerSlug: "",
		triggerSubs: [],
		weeklyDay: "monday",
		weeklyTime: "09:00",
		...overrides,
	};
}

/** What the desktop page injects: a merged composer and every panel. */
function desktopProps(
	overrides: Partial<AgentSettingsFormProps> = {}
): AgentSettingsFormProps {
	return baseProps({
		accessPanel: <div>Access picker</div>,
		acpSessionPanel: <div>Sign-in and sessions</div>,
		agentSetupComposer: <div>Setup composer</div>,
		budgetPanel: <div>Budget panel</div>,
		executionPolicyPanel: <div>Lifecycle panel</div>,
		gatewayRoutingConfig: <div>Routing and account pools</div>,
		trustedFoldersPanel: <div>Trusted folder list</div>,
		...overrides,
	});
}

function render(props: AgentSettingsFormProps): string {
	return renderToStaticMarkup(<AgentSettingsForm {...props} />);
}

/** The labels of the tab strip, in order. */
function tabLabels(html: string): string[] {
	return [...html.matchAll(/role="tab"[^>]*>([^<]+)</g)].map((match) =>
		(match[1] ?? "").replaceAll("&amp;", "&")
	);
}

describe("the Permissions tab", () => {
	test("sits in the essentials after Tools & knowledge", () => {
		const labels = tabLabels(render(desktopProps({ initialTab: "behavior" })));
		expect(labels.slice(0, 4)).toEqual([
			"Behavior",
			"Tools & knowledge",
			"Permissions",
			"Triggers",
		]);
	});

	test("shows Access, Safety profile and Folders, in that order", () => {
		const html = render(desktopProps({ initialTab: "permissions" }));
		const access = html.indexOf("Access picker");
		const safety = html.indexOf("Lifecycle panel");
		const folders = html.indexOf("Trusted folder list");
		expect(access).toBeGreaterThan(-1);
		expect(access).toBeLessThan(safety);
		expect(safety).toBeLessThan(folders);
		expect(html.indexOf(">Access<")).toBeLessThan(access);
		expect(html.indexOf(">Safety profile<")).toBeLessThan(safety);
		expect(html.indexOf(">Folders<")).toBeLessThan(folders);
		expect(html).toContain(`data-setting-id="${AGENT_ACCESS_SETTING_ID}"`);
		expect(html).toContain('data-setting-id="agent.safety-profile"');
		expect(html).toContain('data-setting-id="agent.folders"');
	});

	test("says that both apply and for which tools the stricter one decides", () => {
		const html = render(desktopProps({ initialTab: "permissions" }));
		expect(html).toContain("Access and the safety profile both apply.");
		expect(html).toContain("so the stricter one decides");
		expect(html).toContain("not the safety profile");
	});

	test("says where a folder is trusted and that it counts for every agent", () => {
		const html = render(desktopProps({ initialTab: "permissions" }));
		expect(html).toContain("&quot;Trust folder&quot; notice in a chat");
		expect(html).toContain("counts for every agent on that computer");
	});

	test("is in the simple editor too", () => {
		const html = render(
			desktopProps({ initialTab: "permissions", simple: true })
		);
		expect(tabLabels(html)).toEqual([
			"Behavior",
			"Tools & knowledge",
			"Permissions",
			"Triggers",
		]);
		expect(html).toContain("Access picker");
		expect(html).toContain("Lifecycle panel");
		expect(html).toContain("Trusted folder list");
	});

	test("an agent that is not saved yet is told when it can choose", () => {
		const html = render(
			desktopProps({
				accessPanel: null,
				initialTab: "permissions",
				isNew: true,
			})
		);
		expect(html).toContain(">Access<");
		expect(html).toContain(
			"You can choose the access after you save this agent."
		);
	});

	test("a host that injects nothing for it gets no tab", () => {
		const props = baseProps({ initialTab: "behavior" });
		expect(hasAgentPermissions(props)).toBe(false);
		expect(tabLabels(render(props))).not.toContain("Permissions");
	});

	test("Tools & knowledge no longer carries the lifecycle and safety card", () => {
		const html = render(desktopProps({ initialTab: "tools" }));
		expect(html).not.toContain("Lifecycle panel");
	});
});

describe("the Model tab beside a merged setup composer", () => {
	test("comes back in the advanced tier", () => {
		const labels = tabLabels(render(desktopProps({ initialTab: "behavior" })));
		expect(labels.indexOf("Model")).toBeGreaterThan(labels.indexOf("Triggers"));
		expect(labels.indexOf("Model")).toBeLessThan(labels.indexOf("Connections"));
	});

	test("shows the rest of the model panel and no second model picker", () => {
		const html = render(desktopProps({ initialTab: "model" }));
		expect(html).toContain("Budget panel");
		expect(html).toContain("Routing and account pools");
		expect(html).toContain("Sign-in and sessions");
		expect(html).not.toContain("Model &amp; provider");
		expect(html).not.toContain("Chat model");
		expect(html).not.toContain("Setup composer");
	});

	test("does not show the access picker a second time", () => {
		const html = render(desktopProps({ initialTab: "model" }));
		expect(html).not.toContain("Access picker");
		expect(html).not.toContain("Session defaults");
	});

	test("the picker stays in the composer on Behavior", () => {
		const html = render(desktopProps({ initialTab: "behavior" }));
		expect(html).toContain("Setup composer");
		expect(html).not.toContain("Budget panel");
	});

	test("is absent when the model panel has nothing but the picker", () => {
		const props = baseProps({
			agentSetupComposer: <div>Setup composer</div>,
			initialTab: "behavior",
		});
		expect(hasAgentModelDetails(props)).toBe(false);
		expect(tabLabels(render(props))).not.toContain("Model");
	});

	test("the simple editor stays at its essentials", () => {
		const labels = tabLabels(
			render(desktopProps({ initialTab: "behavior", simple: true }))
		);
		expect(labels).not.toContain("Model");
	});

	test("without a merged composer the Model tab keeps its picker", () => {
		const html = render(
			desktopProps({ agentSetupComposer: undefined, initialTab: "model" })
		);
		expect(html).toContain("Model &amp; provider");
		expect(html).toContain("Budget panel");
	});
});

describe("the search index entries of the Permissions tab", () => {
	test("Access, Safety profile and Folders file under Permissions", () => {
		const permissions = AGENT_SETTINGS_ENTRIES.filter(
			(entry) => entry.tab === "permissions"
		).map((entry) => entry.label);
		expect(permissions).toEqual(["Access", "Safety profile", "Folders"]);
	});

	test("plain words find them", () => {
		expect(searchAgentSettings("full access").map((hit) => hit.id)).toContain(
			AGENT_ACCESS_SETTING_ID
		);
		expect(searchAgentSettings("approval mode").map((hit) => hit.id)).toContain(
			AGENT_ACCESS_SETTING_ID
		);
		expect(
			searchAgentSettings("trusted folders").map((hit) => hit.id)
		).toContain("agent.folders");
		// The name the card had before it moved, which Core's Patrol agent still
		// tells people to look for.
		expect(
			searchAgentSettings("lifecycle & safety").map((hit) => hit.id)
		).toContain("agent.safety-profile");
	});

	test("the picker rows a merged composer replaces are known by id", () => {
		const ids = new Set(AGENT_SETTINGS_ENTRIES.map((entry) => entry.id));
		for (const id of AGENT_MODEL_PICKER_SETTING_IDS) {
			expect(ids.has(id)).toBe(true);
		}
	});
});
