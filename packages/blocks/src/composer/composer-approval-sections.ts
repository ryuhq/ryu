// Which of a composer's ACP sections decide what an agent may do without
// asking, as opposed to how it thinks.
//
// `useAcpSections` (`composer-acp-sections.ts`) returns one `extraSections`
// list: the permission mode first, then one section per agent-advertised config
// option. A surface that keeps the access choice in the agent's settings (the
// desktop: agent editor, Permissions tab) splits that list here, shows the
// approval half in the settings and only the rest in the chat bar. A surface
// with no agent editor (the island) keeps the list whole and never calls this.
//
// Nothing here changes a value: the sections are the hook's own objects, so a
// pick made through either half writes the same per-agent store and rides the
// same request fields (`acp_mode`, `acp_config`).

import {
	type AcpConfigOption,
	isApprovalConfigOption,
} from "./composer-acp-sections.ts";
import type {
	ComposerSettingItem,
	ComposerSettingsSection,
} from "./composer-settings-menu.tsx";
import { isFullAccessEquivalent } from "./full-access-warning.tsx";

/** The key `useAcpSections` gives the permission mode section. */
export const APPROVAL_MODE_SECTION_KEY = "approval";

/** The key `buildConfigOptionSection` gives the section of one config option. */
export function configOptionSectionKey(optionId: string): string {
	return `cfg-${optionId}`;
}

/**
 * The plan mode option Core synthesizes for the managed Pi engine
 * (`PLAN_MODE_CONFIG_ID` in `apps/core/src/sidecar/adapters/acp/config_probe.rs`).
 * Core gives it `category: "mode"`, so {@link isApprovalConfigOption} matches
 * it, but it is a per chat way of working (plan first, then act) and not an
 * access choice: it never widens what the agent may do. It stays a chat bar
 * control.
 */
export const PLAN_MODE_CONFIG_ID = "ryu.plan";

/** Whether an advertised option carries an access choice. */
export function isAccessConfigOption(option: AcpConfigOption): boolean {
	return option.id !== PLAN_MODE_CONFIG_ID && isApprovalConfigOption(option);
}

/**
 * The keys of the sections that carry an access choice: the permission mode,
 * plus every advertised option {@link isAccessConfigOption} matches (Codex
 * ships its Read Only / Auto / Full Access presets as such an option).
 */
export function approvalSectionKeys(
	configOptions: readonly AcpConfigOption[] | null | undefined
): Set<string> {
	const keys = new Set([APPROVAL_MODE_SECTION_KEY]);
	for (const option of configOptions ?? []) {
		if (isAccessConfigOption(option)) {
			keys.add(configOptionSectionKey(option.id));
		}
	}
	return keys;
}

export interface SplitApprovalSections {
	/** Permission mode and approval-like options, in the hook's order. */
	approvalSections: ComposerSettingsSection[];
	/** Everything else: reasoning effort, plan mode, other agent options. */
	tuningSections: ComposerSettingsSection[];
}

/** Split `extraSections` by {@link approvalSectionKeys}, keeping the order. */
export function splitApprovalSections(
	extraSections: readonly ComposerSettingsSection[],
	configOptions: readonly AcpConfigOption[] | null | undefined
): SplitApprovalSections {
	const keys = approvalSectionKeys(configOptions);
	const approvalSections: ComposerSettingsSection[] = [];
	const tuningSections: ComposerSettingsSection[] = [];
	for (const section of extraSections) {
		if (keys.has(section.key)) {
			approvalSections.push(section);
		} else {
			tuningSections.push(section);
		}
	}
	return { approvalSections, tuningSections };
}

/** An access choice that lets the agent act without asking first. */
export interface FullAccessPick {
	/** The chosen value, as the agent names it ("Bypass permissions"). */
	item: ComposerSettingItem;
	/** The section it was chosen in ("Approval", "Sandbox"). */
	sectionLabel: string;
}

/**
 * The first approval section whose current value skips permission prompts, or
 * null. The test is {@link isFullAccessEquivalent}, the one the full access
 * confirm uses, so the chat bar's label and the confirm cannot disagree about
 * what counts. A section with no current value contributes nothing.
 */
export function findFullAccessPick(
	approvalSections: readonly ComposerSettingsSection[]
): FullAccessPick | null {
	for (const section of approvalSections) {
		const item = section.items.find(
			(candidate) => candidate.id === section.value
		);
		if (item && isFullAccessEquivalent(item, section.label)) {
			return { item, sectionLabel: section.label };
		}
	}
	return null;
}
