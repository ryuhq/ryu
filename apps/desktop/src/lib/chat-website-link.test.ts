import { describe, expect, test } from "bun:test";
import { withRyuUtmSource } from "@ryu/ui/lib/ryu-utm-source.ts";
import { openChatWebsiteLink } from "./chat-website-link.ts";

const ORIGINAL = "https://example.com/pulls/7?tab=files#diff";
const TAGGED =
	"https://example.com/pulls/7?tab=files&utm_source=ryuhq.com#diff";

function ways(panel: { kind: string } | null | "fails") {
	const app: string[] = [];
	const browser: string[] = [];
	return {
		app,
		browser,
		openInApp: (address: string) => {
			app.push(address);
			return panel === "fails"
				? Promise.reject(new Error("node unreachable"))
				: Promise.resolve(panel);
		},
		openInBrowser: (address: string) => {
			browser.push(address);
			return Promise.resolve();
		},
	};
}

describe("openChatWebsiteLink", () => {
	test("the fixture is what the chat hands over for an agent's link", () => {
		expect(withRyuUtmSource(ORIGINAL, [])).toBe(TAGGED);
	});

	test("the browser opens the tagged address", async () => {
		const w = ways(null);
		expect(await openChatWebsiteLink(w, TAGGED)).toBeNull();
		expect(w.browser).toEqual([TAGGED]);
	});

	test("an app's panel (the in-app browser) is offered the tagged address too", async () => {
		const w = ways({ kind: "plugin:browser" });
		expect(await openChatWebsiteLink(w, TAGGED)).toEqual({
			kind: "plugin:browser",
		});
		expect(w.app).toEqual([TAGGED]);
		expect(w.app[0]).toContain("utm_source=ryuhq.com");
	});

	test("both ways get one address, the one the link shows", async () => {
		const w = ways(null);
		await openChatWebsiteLink(w, TAGGED);
		expect(w.app).toEqual([TAGGED]);
		expect(w.browser).toEqual(w.app);
	});

	test("the address as the message has it, handed over as well, opens nowhere", async () => {
		// The chat's link component calls its handler with the address to open
		// and the original (`OpenLinkHandler`). A caller that passes both on must
		// not bring the untagged address back to the panel.
		// SAFETY: the extra argument is what is under test.
		const open = openChatWebsiteLink as (
			...args: unknown[]
		) => Promise<unknown>;
		const rows: [panel: Parameters<typeof ways>[0], browser: string[]][] = [
			[null, [TAGGED]],
			[{ kind: "plugin:browser" }, []],
			["fails", [TAGGED]],
		];
		for (const [panel, browser] of rows) {
			const w = ways(panel);
			await open(w, TAGGED, ORIGINAL);
			expect(w.app).toEqual([TAGGED]);
			expect(w.browser).toEqual(browser);
		}
	});

	test("a panel that takes the link keeps the browser closed", async () => {
		const w = ways({ kind: "plugin:pulls" });
		expect(await openChatWebsiteLink(w, TAGGED)).toEqual({
			kind: "plugin:pulls",
		});
		expect(w.browser).toEqual([]);
	});

	test("a failing panel falls back to the browser with the tagged address", async () => {
		const w = ways("fails");
		expect(await openChatWebsiteLink(w, TAGGED)).toBeNull();
		expect(w.app).toEqual([TAGGED]);
		expect(w.browser).toEqual([TAGGED]);
	});

	test("a link of the person's own message opens as written, both ways", async () => {
		const w = ways(null);
		await openChatWebsiteLink(w, ORIGINAL);
		expect(w.app).toEqual([ORIGINAL]);
		expect(w.browser).toEqual([ORIGINAL]);
	});

	test("a browser that fails to open does not throw", async () => {
		const w = ways(null);
		w.openInBrowser = () => Promise.reject(new Error("no browser"));
		expect(await openChatWebsiteLink(w, TAGGED)).toBeNull();
	});
});
