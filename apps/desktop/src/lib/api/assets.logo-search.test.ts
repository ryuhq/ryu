import { afterEach, describe, expect, test } from "bun:test";
import { searchLogos } from "./assets.ts";

const originalFetch = globalThis.fetch;

function stubFetch(response: () => Response): void {
	globalThis.fetch = Object.assign(
		(_input: Parameters<typeof fetch>[0], _init?: RequestInit) =>
			Promise.resolve(response()),
		{ preconnect: originalFetch.preconnect }
	);
}

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("searchLogos", () => {
	test("rejects when the logo service answers with a body that is not JSON", async () => {
		stubFetch(() => new Response("<html>bad gateway</html>", { status: 200 }));

		await expect(searchLogos("github")).rejects.toThrow();
	});

	test("returns the parsed hits for a JSON reply", async () => {
		stubFetch(() =>
			Response.json([
				{ title: "GitHub", route: "https://api.svgl.app/github.svg" },
				{
					title: "Vercel",
					route: {
						dark: "https://api.svgl.app/vercel-dark.svg",
						light: "https://api.svgl.app/vercel-light.svg",
					},
				},
			])
		);

		await expect(searchLogos("g")).resolves.toEqual([
			{ svgUrl: "https://api.svgl.app/github.svg", title: "GitHub" },
			{ svgUrl: "https://api.svgl.app/vercel-light.svg", title: "Vercel" },
		]);
	});
});
