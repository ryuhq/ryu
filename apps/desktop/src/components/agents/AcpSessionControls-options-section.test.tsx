import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { modelRoutingFieldsForInterface } from "@/src/lib/chat-routing.ts";
import {
	AcpOptionRow,
	ryuWorkAccessValue,
} from "./AcpSessionControls-options-section.tsx";

// The closed select shows the agent-advertised option name. A bare
// <SelectValue /> without `items` printed the option id ("acceptEdits").

describe("AcpOptionRow select trigger", () => {
	test("shows the advertised name of the selected option", () => {
		const html = renderToStaticMarkup(
			<AcpOptionRow
				section={{
					ariaLabel: "Approval mode",
					items: [
						{ id: "default", name: "Ask every time" },
						{ id: "acceptEdits", name: "Accept edits" },
					],
					key: "mode",
					label: "Approval mode",
					onChange: () => undefined,
					value: "acceptEdits",
				}}
			/>
		);
		const trigger = html.slice(
			html.indexOf('data-slot="select-trigger"'),
			html.indexOf("</button>")
		);
		expect(trigger).toContain("Accept edits");
		expect(trigger).not.toContain("acceptEdits");
	});
});

// At Ryu Work a chat does not send the stored pick. The Access section there
// shows what the chat sends instead, so these values must be the ones
// `modelRoutingFieldsForInterface("simple", …)` puts on the request.

describe("what the Access section shows at Ryu Work", () => {
	const mode = {
		ariaLabel: "Permission mode",
		items: [
			{ id: "default", name: "Ask before edits" },
			{ id: "bypassPermissions", name: "Bypass permissions" },
		],
		key: "approval",
		label: "Approval",
		onChange: () => undefined,
		// The stored pick, which Ryu Work does not send.
		value: "bypassPermissions",
	};
	const sandbox = {
		ariaLabel: "Sandbox",
		items: [
			{ id: "auto", name: "Auto" },
			{ id: "danger-full-access", name: "Full Access" },
		],
		key: "cfg-sandbox_mode",
		label: "Sandbox",
		onChange: () => undefined,
		value: "danger-full-access",
	};

	test("the safe default the chat sends, not the stored pick", () => {
		const defaults = { config: { sandbox_mode: "auto" }, mode: "default" };
		expect(ryuWorkAccessValue(mode, defaults)).toBe("default");
		expect(ryuWorkAccessValue(sandbox, defaults)).toBe("auto");
		const sent = modelRoutingFieldsForInterface("simple", {
			acpConfig: { sandbox_mode: "danger-full-access" },
			acpMode: "bypassPermissions",
			simpleApprovalDefaults: defaults,
		});
		expect(sent).toEqual({
			acp_config: { sandbox_mode: "auto" },
			acp_mode: "default",
		});
		expect(sent.acp_mode).toBe(ryuWorkAccessValue(mode, defaults));
		expect(sent.acp_config?.sandbox_mode).toBe(
			ryuWorkAccessValue(sandbox, defaults)
		);
	});

	test("nothing when the chat sends none and the agent's default applies", () => {
		const defaults = { config: {}, mode: null };
		expect(ryuWorkAccessValue(mode, defaults)).toBeUndefined();
		expect(ryuWorkAccessValue(sandbox, defaults)).toBeUndefined();
		expect(
			modelRoutingFieldsForInterface("simple", {
				acpMode: "bypassPermissions",
				simpleApprovalDefaults: defaults,
			})
		).toEqual({});
	});
});
