import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

mock.module("@/src/hooks/useImportOperations.ts", () => ({
	useImportOperations: () => ({
		active: false,
		operations: [],
		outcomes: [],
		settled: false,
		start: async () => [],
	}),
}));
const realMigration = await import("@/src/lib/agent-migration.ts");
mock.module("@/src/lib/agent-migration.ts", () => ({
	...realMigration,
	detectMigrationSources: async () => {
		throw new Error("Core is unreachable");
	},
}));

const { MigrationSetup } = await import("./MigrationSetup.tsx");

test("a node that could not be searched says so instead of 'nothing found'", async () => {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	const target = { token: null, url: "http://migration.test" };
	await act(async () => {
		root.render(
			<MigrationSetup
				onContinue={() => undefined}
				onSkip={() => undefined}
				target={target}
			/>
		);
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	const text = host.textContent ?? "";
	expect(text).toContain(
		"Couldn't look for existing setups on this node. Choose a folder instead."
	);
	expect(text).not.toContain("setup was found on this node");
	await act(() => root.unmount());
	host.remove();
});
