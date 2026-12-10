import { afterAll, beforeEach, expect, mock, test } from "bun:test";

// The versions panel has no error state, so the crash reporter is the only
// place a failed read becomes visible; the fake records what would be sent.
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
const { fetchPluginVersionDetail } = await import(
	"./plugins-catalog-sources.ts"
);

let status = 404;
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch() {
		return Response.json(
			{ error: status === 404 ? "no readable manifest at that tag" : "boom" },
			{ status }
		);
	},
});
afterAll(() => server.stop(true));
const target = { url: server.url.toString(), token: "fixture-node" };

beforeEach(() => {
	reports.length = 0;
});

test("a tag with no readable manifest is the normal empty answer", async () => {
	status = 404;
	expect(await fetchPluginVersionDetail(target, "o/r", "v1.0.0")).toBeNull();
	expect(reports).toHaveLength(0);
});

test("any other failure still resolves null but is reported", async () => {
	status = 500;
	expect(await fetchPluginVersionDetail(target, "o/r", "v1.0.0")).toBeNull();
	expect(reports).toHaveLength(1);
	expect(reports[0]?.area).toBe("plugin-version-detail");
	expect(String(reports[0]?.error)).toContain("500");
});
