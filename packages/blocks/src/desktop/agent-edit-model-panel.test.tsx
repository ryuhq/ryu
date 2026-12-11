import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentSettingsForm } from "./agent-edit.tsx";
import type { AgentSettingsFormProps } from "./agent-edit-form-types.ts";
import { AgentModelPanel } from "./agent-edit-model-panel.tsx";

function baseProps(
	overrides: Partial<AgentSettingsFormProps> = {}
): AgentSettingsFormProps {
	return {
		acpCommand: "",
		chatModel: "acp:pi",
		composioActions: [],
		composioConfigured: false,
		composioToolkit: null,
		composioToolkitItems: [],
		composioTriggers: [],
		connectedAccountId: "",
		customCron: "",
		customTone: "",
		dailyTime: "09:00",
		engineOptions: [
			{ id: "acp:pi", label: "Ryu" },
			{ id: "custom", label: "Run a custom agent command…" },
		],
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
		systemPrompt: "",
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

const html = (overrides: Partial<AgentSettingsFormProps> = {}) =>
	renderToStaticMarkup(<AgentModelPanel props={baseProps(overrides)} />);

test("with provider rows the engine choice is the list of providers with their states", () => {
	const markup = html({
		chatModel: "acp:goose",
		onAddMoreAgentProviders: () => undefined,
		providerRows: [
			{ id: "acp:pi", name: "Ryu", state: "ready", upFront: true },
			{ id: "acp:codex", name: "Codex", state: "found", upFront: true },
			{ id: "acp:goose", name: "Goose", state: "not-installed" },
			{ id: "acp:cursor", name: "Cursor", state: "blocked" },
		],
		providerStatus: { canSetUp: true, kind: "not-installed", name: "Goose" },
	});
	expect(markup).toContain('data-slot="provider-field"');
	expect(markup).toContain("Found on this computer");
	// The chosen provider shows though it is not ready and not found.
	expect(markup).toContain('data-provider-id="acp:goose"');
	expect(markup).toContain("Set up Goose");
	// The rest waits in the closed section, which names how many rows it holds.
	expect(markup).toContain("Looking for another provider?");
	expect(markup).not.toContain('data-provider-id="acp:cursor"');
	// The plain select is gone, and the way to manage agents stays.
	expect(markup).not.toContain('id="slot-chat-model"');
	expect(markup).toContain("Add more agent providers");
});

test("a host without provider rows keeps the plain select", () => {
	const markup = html();
	expect(markup).toContain('id="slot-chat-model"');
	expect(markup).not.toContain('data-slot="provider-field"');
});

test("the custom command box shows for the custom engine in either form", () => {
	const markup = html({
		chatModel: "custom",
		providerRows: [
			{ id: "acp:pi", name: "Ryu", state: "ready", upFront: true },
			{ id: "custom", name: "Run a custom agent command…", upFront: true },
		],
		showAcpCommand: true,
	});
	expect(markup).toContain('id="acp-command"');
	expect(markup).toContain("Run a custom agent command…");
});

// The live desktop editor: instructions, agent and model share one composer,
// and the standalone model panel is not shown.
const mergedEditor = (overrides: Partial<AgentSettingsFormProps> = {}) =>
	renderToStaticMarkup(
		<AgentSettingsForm
			{...baseProps({
				agentSetupComposer: <div data-testid="composer">composer</div>,
				initialTab: "behavior",
				onAddMoreAgentProviders: () => undefined,
				piConfig: <div data-testid="pi-config">pi config</div>,
				...overrides,
			})}
		/>
	);

test("an editor with the merged composer shows the provider list under it, without the rest of the model panel", () => {
	const markup = mergedEditor({
		providerRows: [
			{ id: "acp:pi", name: "Ryu", state: "ready", upFront: true },
			{ id: "acp:goose", name: "Goose", state: "not-installed" },
		],
	});
	expect(markup).toContain('data-testid="composer"');
	expect(markup).toContain('data-slot="provider-field"');
	expect(markup.indexOf('data-testid="composer"')).toBeLessThan(
		markup.indexOf('data-slot="provider-field"')
	);
	expect(markup).toContain("Add more agent providers");
	// The injected config panels and the command box of the model panel stay out.
	expect(markup).not.toContain('data-testid="pi-config"');
	expect(markup).not.toContain('id="acp-command"');
	expect(markup).not.toContain('id="slot-chat-model"');
});

test("without provider rows the merged editor shows no engine list at all, as before", () => {
	const markup = mergedEditor();
	expect(markup).toContain('data-testid="composer"');
	expect(markup).not.toContain('data-slot="provider-field"');
	expect(markup).not.toContain("Add more agent providers");
	expect(markup).not.toContain('id="slot-chat-model"');
});
