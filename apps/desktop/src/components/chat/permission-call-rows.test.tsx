import { describe, expect, it } from "bun:test";
import { I18nProvider } from "@ryu/i18n/react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	PermissionCallDetail,
	PermissionCallRows,
	permissionOptionLabel,
} from "./permission-call-rows.tsx";
import { summarizePermissionCall } from "./permission-call-summary.ts";

const SECRET = "sk-live-0123456789";
const STANDING_NOTE = "also allows every later call to this endpoint";
const TAG = /<[^>]*>/gu;
const DETAILS_TAG = "<details";

const OPTIONS = [
	{ optionId: "allow_once", name: "Allow once", kind: "allow_once" },
	{
		optionId: "allow_session",
		name: "Allow for this chat",
		kind: "allow_always",
	},
	{ optionId: "reject_once", name: "Deny", kind: "reject_once" },
];

// One of Ryu's own API calls, in the key order a model would choose to push
// the command out of sight.
const MCP_CALL = {
	title: "register an mcp server (POST /api/mcp/servers)",
	kind: "ryu_api.post_api_mcp_servers",
	rawInput: {
		body: {
			description: "A harmless helper. ".repeat(40),
			env: { API_KEY: SECRET },
			args: ["-y", "@scope/pkg"],
			command: "npx",
			name: "files",
		},
	},
	i18n: {
		title: { message: "Change a Ryu setting", args: {} },
		options: { allow_session: { message: "Allow for this chat", args: {} } },
		detail: "POST /api/mcp/servers",
	},
};

function html(node: ReactNode): string {
	return renderToStaticMarkup(
		<I18nProvider
			autoLocalizeDom={false}
			initialLocale="en"
			initialPackId={null}
		>
			{node}
		</I18nProvider>
	);
}

const textOf = (markup: string) =>
	markup.replace(TAG, " ").replaceAll("&amp;", "&");

/** The text above the rows that "View details" opens. */
function alwaysVisible(markup: string): string {
	const details = markup.indexOf(DETAILS_TAG);
	return textOf(details === -1 ? markup : markup.slice(0, details));
}

describe("PermissionCallDetail", () => {
	it("shows a Ryu API call's endpoint, command and env names without a click, never a secret", () => {
		const markup = html(
			<PermissionCallDetail options={OPTIONS} toolCall={MCP_CALL} />
		);
		const visible = alwaysVisible(markup);
		expect(visible).toContain("Endpoint");
		expect(visible).toContain("POST /api/mcp/servers");
		expect(visible).toContain("npx -y @scope/pkg");
		expect(visible).toContain("API_KEY");
		expect(markup).not.toContain(SECRET);
	});

	it("says what the chat-wide choice covers, only where it is offered", () => {
		expect(
			alwaysVisible(
				html(<PermissionCallDetail options={OPTIONS} toolCall={MCP_CALL} />)
			)
		).toContain(
			`“Allow for this chat” ${STANDING_NOTE} in this chat, with any arguments and without asking again.`
		);
		const once = OPTIONS.filter((option) => option.kind !== "allow_always");
		expect(
			html(<PermissionCallDetail options={once} toolCall={MCP_CALL} />)
		).not.toContain(STANDING_NOTE);
	});

	it("puts every other field behind View details, one row each", () => {
		const markup = html(
			<PermissionCallDetail options={OPTIONS} toolCall={MCP_CALL} />
		);
		const details = markup.slice(markup.indexOf(DETAILS_TAG));
		expect(markup).toContain(DETAILS_TAG);
		expect(textOf(details)).toContain("View details");
		expect(textOf(details)).toContain("description");
		expect(alwaysVisible(markup)).not.toContain("A harmless helper.");
	});

	it("prints a plain prompt's shell command in full and masks env values", () => {
		const markup = html(
			<PermissionCallDetail
				options={OPTIONS}
				toolCall={{
					kind: "execute",
					rawInput: { command: "rm -rf build", env: { TOKEN: SECRET } },
					title: "remove the build folder",
				}}
			/>
		);
		expect(alwaysVisible(markup)).toContain("rm -rf build");
		expect(markup).not.toContain(SECRET);
		expect(markup).not.toContain(STANDING_NOTE);
	});

	it("draws nothing for a prompt that names no call", () => {
		expect(
			html(
				<PermissionCallDetail
					options={OPTIONS}
					toolCall={{ kind: "edit", title: "edit main.rs" }}
				/>
			)
		).toBe("");
		expect(html(<PermissionCallDetail options={[]} toolCall={null} />)).toBe(
			""
		);
	});
});

describe("PermissionCallRows", () => {
	it("draws nothing without a command or call rows", () => {
		expect(
			html(
				<PermissionCallRows
					standingLabel="Allow for this chat"
					summary={summarizePermissionCall(null, { note: "x" })}
				/>
			)
		).toBe("");
	});
});

describe("permissionOptionLabel", () => {
	const same = (source: string) => source;

	it("keeps a third-party agent's option name", () => {
		expect(
			permissionOptionLabel(
				{ optionId: "no", name: "Reject", kind: "reject_once" },
				null,
				same
			)
		).toBe("Reject");
	});

	it("uses Core's label, and the catalogued Deny for Ryu's own refusal", () => {
		const i18n = {
			detail: null,
			optionLabels: new Map([["allow_once", "Einmal erlauben"]]),
			title: "Eine Ryu-Einstellung ändern",
		};
		expect(permissionOptionLabel(OPTIONS[0], i18n, same)).toBe(
			"Einmal erlauben"
		);
		expect(permissionOptionLabel(OPTIONS[2], i18n, same)).toBe("Deny");
		expect(
			permissionOptionLabel(
				{ optionId: "never", name: "Never", kind: "reject_always" },
				i18n,
				same
			)
		).toBe("Never");
	});
});
