// followCollaborationAccount: a release that fails on sign-out or an account
// switch is reported, since the user would otherwise never learn that the
// previous account's unsynced edits were not counted.

import { expect, mock, test } from "bun:test";

const reports: { area: string | undefined; error: unknown }[] = [];

mock.module("./yjs-persistence.ts", () => ({
	migrateLegacyYjsSnapshots: () => Promise.resolve(0),
	setCollaborationAccount: () => undefined,
}));
mock.module("./yjs-provider.ts", () => ({
	releaseCollaborationAccount: () =>
		Promise.reject(new Error("snapshot store unavailable")),
}));
mock.module("@ryu/ui/components/sileo.tsx", () => ({
	toast: { warning: () => undefined },
}));
mock.module("@/src/lib/crash.ts", () => ({
	reportError: (
		error: unknown,
		context?: { tags?: Record<string, string> }
	) => {
		reports.push({ area: context?.tags?.area, error });
		return null;
	},
}));

const { followCollaborationAccount } = await import(
	"./collaboration-account.ts"
);

const flush = () => new Promise((done) => setTimeout(done, 0));

test("a failed release on an account switch is reported, not dropped", async () => {
	let active: string | null = "user-a";
	let notify: () => void = () => undefined;
	const reported: number[] = [];
	await followCollaborationAccount(
		{
			getActiveCollaborationAccountId: () => active,
			onActiveTokenChange: (listener) => {
				notify = listener;
			},
			vaultHydrated: Promise.resolve(),
		},
		(kept) => reported.push(kept)
	);

	active = "user-b";
	notify();
	await flush();

	expect(reported).toEqual([]);
	expect(reports).toHaveLength(1);
	expect(reports[0]?.area).toBe("collaboration-release");
	expect(String(reports[0]?.error)).toContain("snapshot store unavailable");
});
