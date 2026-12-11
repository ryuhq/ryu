import { describe, expect, it } from "bun:test";
import {
	type AcpConfigOption,
	buildConfigOptionSection,
} from "./composer-acp-sections.ts";
import {
	APPROVAL_MODE_SECTION_KEY,
	approvalSectionKeys,
	configOptionSectionKey,
	findFullAccessPick,
	isAccessConfigOption,
	PLAN_MODE_CONFIG_ID,
	splitApprovalSections,
} from "./composer-approval-sections.ts";
import type { ComposerSettingsSection } from "./composer-settings-menu.tsx";

const NOOP = () => undefined;

function modeSection(value: string | undefined): ComposerSettingsSection {
	return {
		ariaLabel: "Permission mode",
		items: [
			{ id: "default", name: "Ask before edits" },
			{ id: "acceptEdits", name: "Accept edits" },
			{ id: "bypassPermissions", name: "Bypass permissions" },
		],
		key: APPROVAL_MODE_SECTION_KEY,
		label: "Approval",
		onChange: NOOP,
		value,
	};
}

const SANDBOX: AcpConfigOption = {
	category: "mode",
	currentValue: "auto",
	id: "sandbox_mode",
	name: "Sandbox",
	options: [
		{ name: "Read Only", value: "read-only" },
		{ name: "Auto", value: "auto" },
		{ name: "Full Access", value: "danger-full-access" },
	],
	type: "select",
};
const EFFORT: AcpConfigOption = {
	category: "thought_level",
	currentValue: "medium",
	id: "thought_level",
	name: "Reasoning effort",
	options: [
		{ name: "Low", value: "low" },
		{ name: "Medium", value: "medium" },
		{ name: "High", value: "high" },
	],
	type: "select",
};
const PLAN: AcpConfigOption = {
	category: "mode",
	currentValue: "off",
	id: PLAN_MODE_CONFIG_ID,
	name: "Plan mode",
	options: [
		{ name: "Off", value: "off" },
		{ name: "On", value: "on" },
	],
	type: "select",
};
const OPTIONS = [SANDBOX, EFFORT, PLAN];

function sections(
	mode: string | undefined,
	picks: Record<string, string> = {}
): ComposerSettingsSection[] {
	return [
		modeSection(mode),
		...OPTIONS.map((option) => buildConfigOptionSection(option, picks, NOOP)),
	];
}

describe("approval section keys", () => {
	it("names the permission mode and every access option", () => {
		expect([...approvalSectionKeys(OPTIONS)].sort()).toEqual([
			APPROVAL_MODE_SECTION_KEY,
			configOptionSectionKey("sandbox_mode"),
		]);
	});

	it("keeps the permission mode when the agent advertises no options", () => {
		expect([...approvalSectionKeys(null)]).toEqual([APPROVAL_MODE_SECTION_KEY]);
	});

	it("does not treat plan mode as an access choice", () => {
		expect(isAccessConfigOption(PLAN)).toBe(false);
		expect(isAccessConfigOption(SANDBOX)).toBe(true);
		expect(isAccessConfigOption(EFFORT)).toBe(false);
	});
});

describe("splitApprovalSections", () => {
	it("moves the approval sections out and keeps the order of both halves", () => {
		const { approvalSections, tuningSections } = splitApprovalSections(
			sections("default"),
			OPTIONS
		);
		expect(approvalSections.map((section) => section.key)).toEqual([
			"approval",
			"cfg-sandbox_mode",
		]);
		expect(tuningSections.map((section) => section.key)).toEqual([
			"cfg-thought_level",
			"cfg-ryu.plan",
		]);
	});

	it("hands back the hook's own section objects, so a pick writes the same store", () => {
		const all = sections("default");
		const { approvalSections, tuningSections } = splitApprovalSections(
			all,
			OPTIONS
		);
		expect(approvalSections[0]).toBe(all[0]);
		expect(approvalSections[1]).toBe(all[1]);
		expect(tuningSections[0]).toBe(all[2]);
	});

	it("leaves no approval section or approval-like option in the chat bar half", () => {
		const { tuningSections } = splitApprovalSections(
			sections("bypassPermissions", { sandbox_mode: "danger-full-access" }),
			OPTIONS
		);
		const keys = approvalSectionKeys(OPTIONS);
		expect(tuningSections.some((section) => keys.has(section.key))).toBe(false);
		expect(
			tuningSections.some((section) =>
				/approval|permission|sandbox|access/i.test(
					`${section.key} ${section.label} ${section.ariaLabel}`
				)
			)
		).toBe(false);
	});
});

describe("findFullAccessPick", () => {
	const approval = (
		mode: string | undefined,
		picks: Record<string, string> = {}
	) => splitApprovalSections(sections(mode, picks), OPTIONS).approvalSections;

	it("finds a permission mode that skips prompts", () => {
		expect(findFullAccessPick(approval("bypassPermissions"))).toEqual({
			item: { id: "bypassPermissions", name: "Bypass permissions" },
			sectionLabel: "Approval",
		});
	});

	it("finds an access option that skips prompts", () => {
		const pick = findFullAccessPick(
			approval("default", { sandbox_mode: "danger-full-access" })
		);
		expect(pick?.sectionLabel).toBe("Sandbox");
		expect(pick?.item.id).toBe("danger-full-access");
	});

	it.each([
		["default"],
		["acceptEdits"],
		[undefined],
	])("finds nothing for the mode %p", (mode) => {
		expect(findFullAccessPick(approval(mode))).toBeNull();
	});

	it("finds nothing when the stored value is not one the agent offers", () => {
		expect(findFullAccessPick(approval("no-such-mode"))).toBeNull();
	});

	it("ignores a prompt skipping value outside the approval sections", () => {
		const effortOnly = splitApprovalSections(
			sections("default"),
			OPTIONS
		).tuningSections;
		expect(findFullAccessPick([])).toBeNull();
		expect(findFullAccessPick(effortOnly)).toBeNull();
	});
});
