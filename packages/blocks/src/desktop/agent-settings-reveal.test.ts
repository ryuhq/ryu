// The DOM half of the agent editor's settings search moved out of
// `agent-settings-search.ts` unchanged. These pin the order it looks in (an
// explicit id, then a row title, then a section heading), that a row which
// mounts late is still found, and that the old import path still serves it.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { AgentSettingsEntry } from "./agent-settings-search.ts";

const registeredDom = globalThis.document === undefined;
if (registeredDom) {
	GlobalRegistrator.register();
}
afterAll(async () => {
	if (registeredDom) {
		await GlobalRegistrator.unregister();
	}
});

const { findAgentSettingElement, revealAgentSetting } = await import(
	"./agent-settings-reveal.ts"
);
const search = await import("./agent-settings-search.ts");

const ACCESS: AgentSettingsEntry = {
	group: "",
	id: "agent.access",
	label: "Access",
	tab: "permissions",
};

function root(html: string): HTMLDivElement {
	const host = document.createElement("div");
	host.innerHTML = html;
	document.body.append(host);
	return host;
}

afterEach(() => {
	document.body.innerHTML = "";
});

describe("findAgentSettingElement", () => {
	test("an explicit data-setting-id wins over a title with the same text", () => {
		const host = root(
			'<div data-slot="item"><span data-slot="item-title">Access</span></div>' +
				'<section data-setting-id="agent.access"><h3>Access</h3></section>'
		);
		expect(findAgentSettingElement(ACCESS, host)?.tagName).toBe("SECTION");
	});

	test("a row title finds its row", () => {
		const host = root(
			'<div data-slot="item" id="row"><span data-slot="item-title"> Access </span></div>'
		);
		expect(findAgentSettingElement(ACCESS, host)?.id).toBe("row");
	});

	test("a section heading is the last resort, by label or by group", () => {
		const host = root("<h3>Access</h3><h3>Model &amp; provider</h3>");
		expect(findAgentSettingElement(ACCESS, host)?.textContent).toBe("Access");
		expect(
			findAgentSettingElement(
				{
					group: "Model & provider",
					id: "agent.chat-model",
					label: "Chat model",
					tab: "model",
				},
				host
			)?.textContent
		).toBe("Model & provider");
	});

	test("nothing that matches is null", () => {
		expect(
			findAgentSettingElement(ACCESS, root("<h3>Folders</h3>"))
		).toBeNull();
	});
});

describe("revealAgentSetting", () => {
	test("waits for a row that mounts after the tab switch, then scrolls to it", async () => {
		const host = root("");
		const scrolled: string[] = [];
		const cancel = revealAgentSetting(ACCESS, host);
		// The row arrives a frame late, as it does after a tab switch.
		await new Promise((resolve) => requestAnimationFrame(resolve));
		const row = document.createElement("section");
		row.dataset.settingId = "agent.access";
		row.scrollIntoView = () => {
			scrolled.push("agent.access");
		};
		host.append(row);
		for (let frame = 0; frame < 5 && scrolled.length === 0; frame += 1) {
			await new Promise((resolve) => requestAnimationFrame(resolve));
		}
		cancel();
		expect(scrolled).toEqual(["agent.access"]);
	});

	test("gives up at the deadline", async () => {
		const host = root("");
		let clock = 0;
		const cancel = revealAgentSetting(ACCESS, host, () => clock);
		clock = 5000;
		await new Promise((resolve) => requestAnimationFrame(resolve));
		await new Promise((resolve) => requestAnimationFrame(resolve));
		const row = document.createElement("section");
		row.dataset.settingId = "agent.access";
		let scrolled = false;
		row.scrollIntoView = () => {
			scrolled = true;
		};
		host.append(row);
		await new Promise((resolve) => requestAnimationFrame(resolve));
		await new Promise((resolve) => requestAnimationFrame(resolve));
		cancel();
		expect(scrolled).toBe(false);
	});

	test("the index module still exports both functions", () => {
		expect(search.findAgentSettingElement).toBe(findAgentSettingElement);
		expect(search.revealAgentSetting).toBe(revealAgentSetting);
	});
});
