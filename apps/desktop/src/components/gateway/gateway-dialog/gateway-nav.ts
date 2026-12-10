import type { GatewaySection } from "@/src/store/useGatewayDialog.ts";
import type { GATEWAY_SECTIONS } from "./gateway-sections.ts";

/**
 * The title of the group that holds the computer's own housekeeping. Its
 * position is load-bearing: the app/plugin settings tabs of a computer
 * ({@link buildEntityNavGroups}) are placed directly before it, so app tabs
 * land below the built-in sections and above the system ones.
 */
export const SYSTEM_GROUP_TITLE = "System";

/**
 * THE COMPUTER LEVEL of the settings (see lib/settings-levels.ts and
 * docs/settings-levels.md): the sidebar groups of the Computer settings dialog,
 * laid out like the App settings dialog (inset sidebar + scrollable pane).
 *
 * The groups, their titles and the order of the rows are a reviewed design,
 * pinned by lib/settings-nav-design.test.ts. A group is titled by what its
 * sections have in common for the person, not by the subsystem that stores
 * them. Order: what a new computer needs first (a model), then its bots, the
 * people who use it, what they may spend and send, what it connects to, the
 * developer tools, the reports, and last the housekeeping of the computer
 * itself and the destructive actions.
 *
 * A section listed in GATEWAY_SECTIONS but missing from a group here renders
 * NOWHERE, with no type error and no warning, so the two lists move together
 * (the design test fails when they do not).
 */
export const GATEWAY_NAV_GROUPS: { items: GatewaySection[]; title?: string }[] =
	[
		{ items: ["overview"] },
		{
			title: "Models",
			items: ["providers", "keys", "routing"],
		},
		{
			// Everything on this computer that is about its bots. The title follows
			// the "agent" wording of the panes below it until the terminology
			// switch is removed.
			title: "Agents",
			items: ["defaults", "runtime", "computer", "import"],
		},
		{
			title: "People",
			items: ["workspace", "permissions"],
		},
		{
			title: "Limits & safety",
			// The settings first, the live view of them last.
			items: ["budgets", "guardrails", "policies", "hooks", "traffic-map"],
		},
		{
			title: "Connect",
			items: [
				"integrations",
				"mcp",
				"connections",
				"network",
				"api",
				"email-alerts",
			],
		},
		{
			title: "Developer",
			items: ["git", "worktrees", "environments", "cloud-environments"],
		},
		{ title: "Reports", items: ["usage", "audit", "evals"] },
		// The computer itself. Not "This device": the picker can point at a remote
		// or cloud computer. Apps register their own tabs under the Apps/Plugins
		// headers, which are placed directly before this group.
		{
			title: SYSTEM_GROUP_TITLE,
			items: [
				"onboarding",
				"privacy",
				"storage",
				"encryption",
				"export",
				"updates",
				"health",
			],
		},
		{ title: "Danger zone", items: ["danger"] },
	];

/** Case-insensitive match of a query against a section's label, hint, keywords. */
export function sectionMatches(
	section: (typeof GATEWAY_SECTIONS)[number],
	query: string
): boolean {
	const haystack =
		`${section.label} ${section.hint} ${section.keywords ?? ""} ${section.value}`.toLowerCase();
	return query
		.toLowerCase()
		.split(/\s+/)
		.filter(Boolean)
		.every((term) => haystack.includes(term));
}
