// The reviewed design of the settings navigation (docs/settings-levels.md):
// the three levels a person sees, the groups and the order of the sections in
// the App and the Computer dialog, their names, and the word "computer".
// A change to a group, an order or a name is a design change and fails here.

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EN_MESSAGES } from "@ryu/i18n";
import {
	GATEWAY_NAV_GROUPS,
	SYSTEM_GROUP_TITLE,
} from "../components/gateway/gateway-dialog/gateway-nav.ts";
import { GATEWAY_SECTIONS } from "../components/gateway/gateway-dialog/gateway-sections.ts";
import { SETTINGS_SECTION_LABELS } from "./settings-index.ts";
import {
	APP_SECTION_LEVELS,
	GATEWAY_SECTION_ALIASES,
	GATEWAY_SECTION_LEVELS,
	offeredShellLevels,
	SETTINGS_LEVELS,
	SHELL_LEVELS,
	shellLevel,
} from "./settings-levels.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "..");
const read = (...parts: string[]) => readFileSync(join(SRC, ...parts), "utf8");

const APP_NAV = read("components", "settings", "settings-dialog-nav.tsx");
const APP_DIALOG = read("components", "settings", "SettingsDialog.tsx");
const COMPUTER_DIALOG = read("components", "gateway", "GatewayDialog.tsx");
const PICKER_ROWS = [
	read("components", "shell", "NodeSelector-dropdown.tsx"),
	read("components", "shell", "NodeSelector-settings-root.tsx"),
];

interface ParsedGroup {
	items: { label: string; literal: boolean; value: string }[];
	title: string | undefined;
	titleKey: string | undefined;
}

/**
 * The static App groups, read from the source text: the module renders a React
 * component in a group header, so a test does not import it (the same reason
 * settings-levels.test.ts reads it as text).
 */
function parseAppGroups(source: string): ParsedGroup[] {
	const start = source.indexOf("export const NAV_GROUPS");
	const end = source.indexOf("\n];", start);
	if (start < 0 || end <= start) {
		throw new Error("NAV_GROUPS was not found in settings-dialog-nav.tsx");
	}
	const body = source.slice(start, end);
	return body
		.split(/\n\t\{\n/)
		.slice(1)
		.map((chunk) => ({
			title: /\n\t\ttitle: "([^"]+)"/.exec(`\n${chunk}`)?.[1],
			titleKey: /\n\t\ttitleKey: "([^"]+)"/.exec(`\n${chunk}`)?.[1],
			items: [
				...chunk.matchAll(
					/\bvalue:\s*"([a-z-]+)",\s*label:\s*"([^"]+)"(,\s*literal:\s*true)?/g
				),
			].map((m) => ({
				value: m[1] ?? "",
				label: m[2] ?? "",
				literal: m[3] !== undefined,
			})),
		}));
}

const APP_GROUPS = parseAppGroups(APP_NAV);

/** The official literal catalogs, one per language the app ships. */
const LOCALES = [
	"ar",
	"de",
	"es",
	"fr",
	"hi",
	"it",
	"ja",
	"ko",
	"pl",
	"pt-BR",
	"ru",
	"zh-CN",
];
const CATALOG_DIR = join(SRC, "..", "..", "..", "packages", "i18n", "locales");
const literalCatalog = (locale: string): Record<string, string> =>
	JSON.parse(readFileSync(join(CATALOG_DIR, `${locale}.json`), "utf8"));

/** Words a settings name must not use for the machine a person connects to. */
const OLD_MACHINE_WORD = /\b(node|nodes|gateway|gateways|server|servers)\b/i;
/** "device" stays for phones and paired devices only. */
const DEVICE_WORD = /\bdevices?\b/i;

describe("the three levels", () => {
	it("are App, Computer and Bot, in that order", () => {
		expect([...SHELL_LEVELS]).toEqual(["app", "computer", "bot"]);
	});

	it("show the account and the organization inside App", () => {
		expect(SETTINGS_LEVELS.map(shellLevel)).toEqual([
			"app",
			"app",
			"app",
			"computer",
			"bot",
		]);
	});

	it("offer every level where each one can open", () => {
		expect(
			offeredShellLevels({
				canOpenBots: true,
				canOpenComputer: true,
				current: "app",
			})
		).toEqual(["app", "computer", "bot"]);
	});

	it("leave out a level that cannot open on this surface", () => {
		expect(
			offeredShellLevels({
				canOpenBots: true,
				canOpenComputer: false,
				current: "app",
			})
		).toEqual(["app", "bot"]);
		expect(
			offeredShellLevels({
				canOpenBots: false,
				canOpenComputer: true,
				current: "app",
			})
		).toEqual(["app", "computer"]);
	});

	it("always offer the level a person is in", () => {
		expect(
			offeredShellLevels({
				canOpenBots: false,
				canOpenComputer: false,
				current: "computer",
			})
		).toEqual(["app", "computer"]);
	});

	it("are switched from the top of both dialogs, with no cross link row left", () => {
		expect(APP_DIALOG).toContain("<SettingsLevelSwitch");
		expect(APP_DIALOG).toContain('level="app"');
		expect(COMPUTER_DIALOG).toContain("<SettingsLevelSwitch");
		expect(COMPUTER_DIALOG).toContain('level="computer"');
		// The switch comes before the search field of each sidebar.
		expect(APP_DIALOG.indexOf("<SettingsLevelSwitch")).toBeLessThan(
			APP_DIALOG.indexOf("settings.search.label")
		);
		expect(COMPUTER_DIALOG.indexOf("<SettingsLevelSwitch")).toBeLessThan(
			COMPUTER_DIALOG.indexOf("<GatewayNodeScopePicker")
		);
		expect(APP_DIALOG).not.toContain("settings.search.gateway_settings");
		expect(APP_DIALOG).not.toContain("settings.search.device_settings");
		expect(COMPUTER_DIALOG).not.toContain("App settings");
	});
});

describe("App settings navigation", () => {
	it("has the designed groups, sections and order", () => {
		expect(
			APP_GROUPS.map((g) => [g.title ?? null, g.items.map((i) => i.value)])
		).toEqual([
			[null, ["general", "appearance", "sounds", "voice", "keyboard"]],
			[
				"Your account",
				[
					"profile",
					"account",
					"sessions",
					"stats",
					"ryu-apps",
					"authorized-apps",
					"referrals",
					"sync",
				],
			],
			["Organization", ["billing", "teams", "credits", "usage"]],
			["Advanced", ["updates", "developer"]],
		]);
	});

	it("places every App section in exactly one group", () => {
		const values = APP_GROUPS.flatMap((g) => g.items.map((i) => i.value));
		expect(new Set(values).size).toBe(values.length);
		expect([...values].sort()).toEqual(Object.keys(APP_SECTION_LEVELS).sort());
	});

	it("names the sections as designed, in sentence case", () => {
		const labels = Object.fromEntries(
			APP_GROUPS.flatMap((g) => g.items.map((i) => [i.value, i.label]))
		);
		expect(labels.account).toBe("Sign-in & security");
		expect(labels.keyboard).toBe("Keyboard shortcuts");
		expect(labels.sync).toBe("Settings sync");
		expect(labels.sessions).toBe("Sessions & devices");
	});

	it("holds the title of a group with a keyed message in the English catalog", () => {
		const messages: Record<string, string> = EN_MESSAGES;
		const keyed = APP_GROUPS.filter((g) => g.titleKey !== undefined);
		expect(keyed.map((g) => g.title)).toEqual(["Advanced"]);
		for (const group of keyed) {
			expect(messages[group.titleKey ?? ""]).toBe(group.title ?? "");
		}
	});

	it("shows the same name in the sidebar and in the English catalog", () => {
		const messages: Record<string, string> = EN_MESSAGES;
		for (const item of APP_GROUPS.flatMap((g) => g.items)) {
			const keyed = messages[`settings.nav.${item.value}`];
			// A literal row does not read its keyed message.
			if (keyed !== undefined && !item.literal) {
				expect(`${item.value}: ${keyed}`).toBe(`${item.value}: ${item.label}`);
			}
		}
	});

	it("shows a renamed section as a literal, not through its old keyed name", () => {
		const literal = APP_GROUPS.flatMap((g) => g.items)
			.filter((i) => i.literal)
			.map((i) => i.value);
		expect(literal).toEqual(["account"]);
	});
});

describe("Computer settings navigation", () => {
	it("has the designed groups, sections and order", () => {
		expect(GATEWAY_NAV_GROUPS.map((g) => [g.title ?? null, g.items])).toEqual([
			[null, ["overview"]],
			["Models", ["providers", "keys", "routing"]],
			["Agents", ["defaults", "runtime", "computer", "import"]],
			["People", ["workspace", "permissions"]],
			[
				"Limits & safety",
				["budgets", "guardrails", "policies", "hooks", "traffic-map"],
			],
			[
				"Connect",
				[
					"integrations",
					"mcp",
					"connections",
					"network",
					"api",
					"email-alerts",
				],
			],
			["Developer", ["git", "worktrees", "environments", "cloud-environments"]],
			["Reports", ["usage", "audit", "evals"]],
			[
				"System",
				[
					"onboarding",
					"privacy",
					"storage",
					"encryption",
					"export",
					"updates",
					"health",
				],
			],
			["Danger zone", ["danger"]],
		]);
	});

	it("places every Computer section in exactly one group", () => {
		const values: string[] = GATEWAY_NAV_GROUPS.flatMap((g) => g.items);
		expect(new Set(values).size).toBe(values.length);
		const canonical = Object.keys(GATEWAY_SECTION_LEVELS).filter(
			(section) => !Object.hasOwn(GATEWAY_SECTION_ALIASES, section)
		);
		expect([...values].sort()).toEqual(canonical.sort());
	});

	it("keeps the System group where the app and plugin tabs are placed", () => {
		const titles = GATEWAY_NAV_GROUPS.map((g) => g.title);
		expect(titles.at(-2)).toBe(SYSTEM_GROUP_TITLE);
		expect(titles.at(-1)).toBe("Danger zone");
	});

	it("names the renamed sections as designed", () => {
		const labels = new Map(GATEWAY_SECTIONS.map((s) => [s.value, s.label]));
		expect(labels.get("workspace")).toBe("Members");
		expect(labels.get("computer")).toBe("Computer use");
		expect(labels.get("onboarding")).toBe("Setup");
	});
});

describe("the word for the machine is computer", () => {
	it("in every group title and section name of the Computer dialog", () => {
		const names = [
			...GATEWAY_NAV_GROUPS.map((g) => g.title ?? ""),
			...GATEWAY_SECTIONS.map((s) => s.label),
		];
		const wrong = names.filter(
			(name) =>
				// The protocol calls its programs MCP servers.
				name !== "MCP server" &&
				(OLD_MACHINE_WORD.test(name) || DEVICE_WORD.test(name))
		);
		expect(wrong).toEqual([]);
	});

	it("in every hint that is shown under a pane title", () => {
		const wrong = GATEWAY_SECTIONS.filter(
			(s) =>
				s.showHint &&
				(OLD_MACHINE_WORD.test(s.hint) || DEVICE_WORD.test(s.hint))
		).map((s) => `${s.value}: ${s.hint}`);
		expect(wrong).toEqual([]);
	});

	it("in every group title and section name of the App dialog", () => {
		const names = [
			...APP_GROUPS.map((g) => g.title ?? ""),
			...APP_GROUPS.flatMap((g) => g.items.map((i) => i.label)),
		];
		const wrong = names.filter(
			(name) =>
				OLD_MACHINE_WORD.test(name) ||
				// Sessions & devices lists phones and browsers, not computers.
				(name !== "Sessions & devices" && DEVICE_WORD.test(name))
		);
		expect(wrong).toEqual([]);
	});

	it("on the rows that open the Computer dialog from the computer picker", () => {
		for (const source of PICKER_ROWS) {
			expect(source).toContain("Computer settings");
			expect(source).not.toContain("Gateway settings");
			expect(source).not.toContain("Device settings");
		}
	});
});

describe("one name per section", () => {
	it("is shared by the sidebar and the search result breadcrumb", () => {
		const breadcrumb: Record<string, string> = SETTINGS_SECTION_LABELS;
		// `usage` and `updates` exist in both dialogs under one key of the
		// breadcrumb table, and `access` is an alias, so they are not compared.
		const shared = new Set(["usage", "updates", "access"]);
		const sidebar: [string, string][] = [
			...APP_GROUPS.flatMap((g) =>
				g.items.map((i): [string, string] => [i.value, i.label])
			),
			...GATEWAY_SECTIONS.map((s): [string, string] => [s.value, s.label]),
		];
		const differing = sidebar
			.filter(([value]) => !shared.has(value) && value in breadcrumb)
			.filter(([value, label]) => breadcrumb[value] !== label)
			.map(([value, label]) => `${value}: ${label} / ${breadcrumb[value]}`);
		expect(differing).toEqual([]);
	});
});

describe("the navigation names in every language", () => {
	// Names that are literal messages: the level switch, the group titles and
	// rows without a keyed message, every name of the Computer dialog, the
	// shown hints, the picker row and the breadcrumb of a search result.
	const literals = [
		"App",
		"Computer",
		"Bot",
		"Settings",
		"Computer settings",
		...APP_GROUPS.filter((g) => g.title && !g.titleKey).map(
			(g) => g.title ?? ""
		),
		...APP_GROUPS.flatMap((g) => g.items)
			.filter((i) => i.literal)
			.map((i) => i.label),
		"Keyboard shortcuts",
		"Settings sync",
		...GATEWAY_NAV_GROUPS.map((g) => g.title ?? "").filter(Boolean),
		...GATEWAY_SECTIONS.map((s) => s.label),
		...GATEWAY_SECTIONS.filter((s) => s.showHint).map((s) => s.hint),
	];

	it("are translated in each official literal catalog", () => {
		const missing: string[] = [];
		for (const locale of LOCALES) {
			const catalog = literalCatalog(locale);
			for (const source of new Set(literals)) {
				if (!catalog[source]) {
					missing.push(`${locale}: ${source}`);
				}
			}
		}
		expect(missing).toEqual([]);
	});

	it("say App, Computer and Bot for the three levels", () => {
		const names =
			/app: tl\("App"\),\s*bot: tl\("Bot"\),\s*computer: tl\("Computer"\),/;
		expect(
			names.test(read("components", "settings", "SettingsLevelSwitch.tsx"))
		).toBe(true);
	});

	it("leave the key set of the named packs as it was", () => {
		// A new or removed key would force every named pack into the commit.
		const english: Record<string, string> = EN_MESSAGES;
		expect(english["settings.level.app"]).toBeUndefined();
		expect(english["settings.nav.keyboard"]).toBe("Keyboard shortcuts");
		expect(english["settings.nav.sync"]).toBe("Settings sync");
	});
});
