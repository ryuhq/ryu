// What is left of the access choice in the chat bar: one read-only label.
//
// The label and its opener are rendered here. The wiring around them is read
// from the sources, because the composer hook mounts only inside the whole
// signed-in shell: the chat bar's sections must come from the half of the split
// that holds no access choice, and the label must show only where a turn sends
// the stored choice.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AGENT_ACCESS_SETTING_ID } from "@ryu/blocks/desktop/agent-settings-search.ts";
import { renderToStaticMarkup } from "react-dom/server";
import {
	agentPermissionsTab,
	ComposerFullAccessLabel,
} from "@/components/agent-elements/input/composer-full-access-label.tsx";

const DESKTOP = new URL("../../../", import.meta.url);

function source(path: string): string {
	return readFileSync(fileURLToPath(new URL(path, DESKTOP)), "utf8");
}

describe("the Full access label", () => {
	test("reads Full access and names the agent's own word for it", () => {
		const html = renderToStaticMarkup(
			<ComposerFullAccessLabel
				modeName="Bypass permissions"
				onOpen={() => undefined}
			/>
		);
		expect(html).toContain(">Full access<");
		expect(html).toContain('data-testid="composer-full-access-label"');
		expect(html).toContain("This agent is set to Bypass permissions");
		expect(html.startsWith("<button")).toBe(true);
	});

	test("offers nothing to pick: it is one button with no menu", () => {
		const html = renderToStaticMarkup(
			<ComposerFullAccessLabel
				modeName="Full Access"
				onOpen={() => undefined}
			/>
		);
		expect(html.match(/<button/g)?.length).toBe(1);
		expect(html).not.toContain("aria-haspopup");
		expect(html).not.toContain("<select");
	});

	test("is plain text where no tab can be opened", () => {
		const html = renderToStaticMarkup(
			<ComposerFullAccessLabel modeName="Bypass permissions" />
		);
		expect(html.startsWith("<span")).toBe(true);
		expect(html).toContain(">Full access<");
	});

	test("opens the agent's editor on the Access section", () => {
		expect(agentPermissionsTab({ id: "acp:claude", name: "Claude" })).toEqual({
			options: {
				mountContext: { setting: AGENT_ACCESS_SETTING_ID },
				title: "Claude",
			},
			path: "/agents/acp:claude/edit",
		});
	});
});

describe("the chat bar's wiring", () => {
	const hook = source(
		"components/agent-elements/input/use-composer-acp-sections.ts"
	);
	const controls = source(
		"components/agent-elements/input/composer-agent-controls.tsx"
	);

	test("the desktop hook hands the chat bar the half without the access choice", () => {
		expect(hook).toContain("extraSections: allSections,");
		expect(hook).toContain(
			"const { approvalSections, tuningSections: extraSections } = useMemo("
		);
		expect(hook).toContain(
			"splitApprovalSections(allSections, acpSessionConfig?.configOptions)"
		);
		// Nothing but the split's own input reads the whole list.
		expect(hook.match(/\ballSections\b/g)?.length).toBe(3);
	});

	test("no chat bar surface reads the access sections", () => {
		for (const path of [
			"components/agent-elements/input/composer-agent-controls.tsx",
			"components/agent-elements/input/universal-picker-settings.tsx",
			"src/components/assistant/useComposerSlot.tsx",
			"src/pages/ChatPage.composer-controls.tsx",
			"src/pages/ChatPage.model-selection.ts",
		]) {
			expect(source(path).includes("approvalSections")).toBe(false);
		}
	});

	test("the agent editor is the one place that renders them", () => {
		const editor = source(
			"src/components/agents/AcpSessionControls-options-section.tsx"
		);
		expect(editor).toContain("approvalSections");
		expect(source("src/pages/AgentEditPage-panels.tsx")).toContain(
			"<AgentAccessSection agentId={effectiveAgentId} />"
		);
	});

	test("the label shows only at the level where a turn sends the choice", () => {
		expect(controls).toContain(
			"showTuningSections && fullAccessPick && agentId ? ("
		);
		expect(controls).toContain(
			"!managedProduct && showsComposerTuning(interfaceLevel)"
		);
		expect(controls.match(/<ComposerFullAccessLabel\b/g)?.length).toBe(1);
	});

	test("the chat page and the shared composer slot both pass the pick", () => {
		for (const path of [
			"src/components/assistant/useComposerSlot.tsx",
			"src/pages/ChatPage.composer-controls.tsx",
		]) {
			const text = source(path);
			expect(text).toContain("fullAccessPick: acp.fullAccessPick,");
			expect(text).toContain("onOpenAgentPermissions:");
		}
	});
});
