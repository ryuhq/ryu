// A chat's learning-privacy flag that cannot be read keeps the menu's default
// label, but the failed read is reported instead of vanishing.
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ChatRowHandlers } from "./sidebar-chat-row-types.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const reports: { area: string | undefined; error: unknown }[] = [];
let readExclusion: () => Promise<{ excluded: boolean }>;

// Real modules are loaded before any is mocked: a factory that imports its own
// path would wait on itself.
const crash = await import("@/src/lib/crash.ts");
const learn = await import("@/src/lib/api/learn.ts");
const contributions = await import("@/src/hooks/usePluginContributions.ts");
mock.module("@/src/lib/crash.ts", () => ({
	...crash,
	reportError: (
		error: unknown,
		context?: { tags?: Record<string, string> }
	) => {
		reports.push({ area: context?.tags?.area, error });
		return null;
	},
}));
mock.module("@/src/lib/api/learn.ts", () => ({
	...learn,
	getConversationLearningExclusion: () => readExclusion(),
}));
mock.module("@/src/hooks/usePluginContributions.ts", () => ({
	...contributions,
	usePluginContributions: () => ({ context_menu_items: [] }),
}));

const { useChatRowActions } = await import("./sidebar-chat-row-actions.ts");

const handlers = {
	target: { token: "fixture-node", url: "https://node.fixture" },
} as unknown as ChatRowHandlers;

function Probe() {
	const { learningLabel } = useChatRowActions(
		{
			createdAt: 1,
			id: "chat-1",
			messages: [],
			title: "Quarterly plan",
			updatedAt: 1,
		},
		handlers,
		null,
		true
	);
	return <span>{learningLabel}</span>;
}

let root: Root | undefined;
let client: QueryClient;
beforeEach(() => {
	reports.length = 0;
	client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	client.clear();
});

async function mount() {
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () =>
		root?.render(
			<QueryClientProvider client={client}>
				<Probe />
			</QueryClientProvider>
		)
	);
}

async function settle() {
	for (let i = 0; i < 10; i++) {
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 5));
		});
	}
}

test("an unreadable learning flag keeps the default label and is reported", async () => {
	readExclusion = () => Promise.reject(new Error("learning store offline"));
	await mount();
	await settle();
	expect(document.body.textContent).toBe("Exclude from learning");
	expect(reports).toHaveLength(1);
	expect(reports[0]?.area).toBe("chat-learning-privacy");
	expect(String(reports[0]?.error)).toContain("learning store offline");
});

test("a readable learning flag shows its state and reports nothing", async () => {
	readExclusion = () => Promise.resolve({ excluded: true });
	await mount();
	await settle();
	expect(document.body.textContent).toBe("Include in learning");
	expect(reports).toHaveLength(0);
});
