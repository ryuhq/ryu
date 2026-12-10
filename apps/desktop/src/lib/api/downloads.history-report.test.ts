import { afterAll, beforeEach, expect, mock, test } from "bun:test";

// The crash reporter is the only place a failed history read becomes visible,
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
const { listDownloadHistory } = await import("./downloads.ts");

let status = 200;
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch() {
		return status === 200
			? Response.json({ history: [] })
			: Response.json({ error: "history unavailable" }, { status });
	},
});
afterAll(() => server.stop(true));
const target = { url: server.url.toString(), token: "fixture-node" };

beforeEach(() => {
	reports.length = 0;
});

test("a failed history read still renders empty but is reported", async () => {
	status = 500;
	expect(await listDownloadHistory(target)).toEqual([]);
	expect(reports).toHaveLength(1);
	expect(reports[0]?.area).toBe("downloads-history");
	expect(String(reports[0]?.error)).toContain("500");
});

test("an older Core without the endpoint is not a fault", async () => {
	status = 404;
	expect(await listDownloadHistory(target)).toEqual([]);
	expect(reports).toHaveLength(0);
});
