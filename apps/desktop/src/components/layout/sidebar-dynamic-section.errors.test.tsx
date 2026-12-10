import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { IDLE_REORDER_SHIFT } from "@ryu/ui/hooks/use-reorder-shift.tsx";
import type { ReactNode } from "react";
import type { SectionDnd, SectionMenu } from "./sidebar-section.tsx";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// The toasts are what the person sees; record them instead of rendering.
const errors: { description?: string; title: string }[] = [];
mock.module("sileo", () => ({
	sileo: {
		error: (options: { description?: string; title: string }) => {
			errors.push({ description: options.description, title: options.title });
		},
		success: () => undefined,
	},
	Toaster: () => null,
}));

const node = { url: "http://section.fixture.test", token: "t", userJwt: null };
mock.module("@/src/hooks/useActiveNode.ts", () => ({
	useActiveNode: () => node,
}));
mock.module("@/src/hooks/useChatDateGrouping.ts", () => ({
	useChatDateGrouping: () => [false],
}));
mock.module("@/src/contexts/TabsContext.tsx", () => ({
	useTabSelector: <T,>(select: (state: { openTab: () => void }) => T) =>
		select({ openTab: () => undefined }),
}));
mock.module("@/src/hooks/useSidebarSectionSource.ts", () => ({
	sidebarSectionQueryOptions: () => ({
		queryKey: ["contributed-section-fixture"],
		queryFn: async () => ({}),
	}),
}));
const realClient = await import("@/src/lib/api/client.ts");
mock.module("@/src/lib/api/client.ts", () => ({
	...realClient,
	requestHeaders: async () => ({}),
}));
const realSpecs = await import("@/src/lib/api/plugin-contribution-specs.ts");
mock.module("@/src/lib/api/plugin-contribution-specs.ts", () => ({
	...realSpecs,
	pluginSidebarSpec: () => ({
		create: { http: { method: "POST", path: "/api/notes" } },
	}),
}));
const realViews = await import("@ryu/app-host/views");
mock.module("@ryu/app-host/views", () => ({
	...realViews,
	renderContributionActionHttp: () => ({ method: "POST", path: "/api/notes" }),
}));
const realSection = await import("./sidebar-section.tsx");
mock.module("./sidebar-section.tsx", () => ({
	...realSection,
	SectionAddButton: ({
		onClick,
		title,
	}: {
		onClick: () => void;
		title: string;
	}) => (
		<button onClick={onClick} type="button">
			{title}
		</button>
	),
	SidebarSection: ({
		action,
		children,
	}: {
		action?: ReactNode;
		children: ReactNode;
	}) => (
		<section>
			{action}
			{children}
		</section>
	),
}));
mock.module("./sidebar-dynamic-section-rows.tsx", () => ({
	renderContributedSectionRows: () => null,
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import(
	"@tanstack/react-query"
);
const { DECLARATIVE_HTTP_GRANT } = realViews;
const { DynamicSidebarSection } = await import("./sidebar-dynamic-section.tsx");

const originalFetch = globalThis.fetch;
const NativeResponse = globalThis.Response;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: InstanceType<typeof QueryClient>;

beforeEach(() => {
	errors.length = 0;
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	client.clear();
	globalThis.fetch = originalFetch;
});

const contribution = {
	approved_grants: [DECLARATIVE_HTTP_GRANT],
	id: "notes",
	plugin: "notes-app",
	spec: {},
	title: "Notes",
} as unknown as Parameters<typeof DynamicSidebarSection>[0]["contribution"];

// SidebarSection is mocked above, so the drag and menu chrome is never used.
const dnd: SectionDnd = {
	draggingKey: null,
	dragOverKey: null,
	onDragEnd: () => undefined,
	onDragOver: () => undefined,
	onDragStart: () => undefined,
	onDrop: () => undefined,
	order: [],
	shift: IDLE_REORDER_SHIFT,
};
const menu: SectionMenu = {
	canMove: () => false,
	onHide: () => undefined,
	onMove: () => undefined,
	onOpenCustomize: () => undefined,
	onSetChatView: () => undefined,
	onSetPageSize: () => undefined,
	onSetSort: () => undefined,
};

async function clickCreate() {
	await act(async () =>
		root.render(
			<QueryClientProvider client={client}>
				<DynamicSidebarSection
					collapsed={false}
					contribution={contribution}
					dnd={dnd}
					menu={menu}
					onToggleCollapsed={() => undefined}
					pageSize={0}
					sort="default"
				/>
			</QueryClientProvider>
		)
	);
	const button = container.querySelector("button");
	if (!button) {
		throw new Error("The section rendered no create button");
	}
	await act(async () => {
		button.click();
		await new Promise((resolve) => setTimeout(resolve, 10));
	});
}

test("a create the app refuses is shown, not dropped", async () => {
	globalThis.fetch = (async () =>
		new NativeResponse("{}", { status: 500 })) as unknown as typeof fetch;
	await clickCreate();
	expect(errors).toEqual([
		{ title: "Couldn't add Notes", description: "HTTP 500" },
	]);
});

test("a create that never reaches the app is shown, not dropped", async () => {
	globalThis.fetch = (async () => {
		throw new Error("offline");
	}) as unknown as typeof fetch;
	await clickCreate();
	expect(errors).toEqual([
		{ title: "Couldn't add Notes", description: "offline" },
	]);
});
