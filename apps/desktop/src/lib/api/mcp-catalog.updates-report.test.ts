import { afterAll, beforeEach, expect, mock, test } from "bun:test";

// The crash reporter is the only place a failed update check becomes visible,
// so the fake records what would be sent.
const reports: { area: string | undefined; error: unknown }[] = [];
mock.module("@/src/lib/crash.ts", () => ({
	reportError: (
		error: unknown,
		context?: { tags?: Record<string, string> }
	) => {
		reports.push({ area: context?.tags?.area, error });
		return null;
	},
}));
const { listMcpUpdates } = await import("./mcp-catalog.ts");

let status = 200;
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch() {
		return status === 200
			? Response.json({
					updates: [{ catalog_id: "github", latest_version: "2.0.0" }],
				})
			: Response.json({ error: "registry unavailable" }, { status });
	},
});
afterAll(() => server.stop(true));
const target = { url: server.url.toString(), token: "fixture-node" };

beforeEach(() => {
	reports.length = 0;
});

test("a failed update check renders nothing but is reported", async () => {
	status = 502;
	expect(await listMcpUpdates(target)).toEqual([]);
	expect(reports).toHaveLength(1);
	expect(reports[0]?.area).toBe("mcp-updates");
	expect(String(reports[0]?.error)).toContain("502");
});

test("an older Core without the endpoint is not a fault", async () => {
	status = 404;
	expect(await listMcpUpdates(target)).toEqual([]);
	expect(reports).toHaveLength(0);
});

test("a working check returns the updates and reports nothing", async () => {
	status = 200;
	expect(await listMcpUpdates(target)).toEqual([
		{
			catalogId: "github",
			currentVersion: null,
			latestVersion: "2.0.0",
			name: "github",
			source: null,
		},
	]);
	expect(reports).toHaveLength(0);
});
