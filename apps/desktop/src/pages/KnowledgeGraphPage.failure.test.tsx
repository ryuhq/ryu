import { afterEach, expect, mock, test } from "bun:test";
import {
	button,
	click,
	registerDomWithNativeNetworking,
	text,
	until,
} from "../components/settings/unswept-b.test-support.ts";

// The knowledge graph falls back to an empty graph ("No pages yet") when Core
// cannot read it, so that failed read must be reported. Clicking a pending
// link target creates the page; a refused create must show an error toast.
registerDomWithNativeNetworking();

const reported: { area?: string; error: unknown }[] = [];
mock.module("@/src/lib/crash.ts", () => ({
	reportError: (error: unknown, context?: { tags?: { area?: string } }) => {
		reported.push({ area: context?.tags?.area, error });
		return null;
	},
}));

interface GraphNode {
	id: string;
	pending?: boolean;
	title: string;
}

// React Flow needs layout measurement happy-dom does not provide, so the
// graph canvas is replaced by one button per node that calls onOpenNode.
mock.module("@/src/components/spaces/KnowledgeGraph.tsx", () => ({
	KnowledgeGraph: ({
		graph,
		onOpenNode,
	}: {
		graph: { nodes: GraphNode[] };
		onOpenNode: (node: GraphNode) => void;
	}) => (
		<div>
			{graph.nodes.length === 0 ? <p>No pages yet</p> : null}
			{graph.nodes.map((node) => (
				<button key={node.id} onClick={() => onOpenNode(node)} type="button">
					{`Open ${node.title}`}
				</button>
			))}
		</div>
	),
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { TabsContext } = await import("../contexts/TabsContext.tsx");
const { default: KnowledgeGraphPage } = await import("./KnowledgeGraphPage.tsx");

type Root = ReturnType<typeof createRoot>;

const realFetch = globalThis.fetch;
const opened: string[] = [];
let root: Root | null = null;

function stubCore(graph: "fails" | "pending"): void {
	globalThis.fetch = (async (
		input: Parameters<typeof fetch>[0],
		init?: RequestInit
	) => {
		const request = input instanceof Request ? input : null;
		const method = (request?.method ?? init?.method ?? "GET").toUpperCase();
		const url = new URL(
			request ? request.url : String(input),
			"http://127.0.0.1:7980"
		);
		if (method === "GET" && url.pathname.includes("graph")) {
			if (graph === "fails") {
				return Response.json({ error: "Graph index is busy" }, { status: 500 });
			}
			return Response.json({
				edges: [],
				nodes: [
					{
						id: "pending:Roadmap",
						kind: "pending",
						pending: true,
						space_id: "space-1",
						title: "Roadmap",
					},
				],
			});
		}
		return Response.json({ error: "Space is read-only" }, { status: 403 });
	}) as typeof fetch;
	window.fetch = globalThis.fetch;
}

async function renderPage(): Promise<void> {
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	const tabs = {
		openTab: (path: string) => {
			opened.push(path);
		},
	};
	await act(async () =>
		root?.render(
			<TabsContext.Provider value={tabs as never}>
				<Toaster />
				<KnowledgeGraphPage spaceId="space-1" />
			</TabsContext.Provider>
		)
	);
}

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	globalThis.fetch = realFetch;
	window.fetch = realFetch;
	reported.length = 0;
	opened.length = 0;
	sileo.clear();
	document.body.replaceChildren();
});

test("a failed graph read is reported, not only shown as an empty graph", async () => {
	stubCore("fails");
	await renderPage();
	await until(() => text().includes("No pages yet"), "empty fallback graph");

	expect(reported.map((entry) => entry.area)).toEqual(["knowledge-graph"]);
	expect(reported[0]?.error).toBeInstanceOf(Error);
});

test("a refused create for a pending link target shows an error toast", async () => {
	stubCore("pending");
	await renderPage();
	await until(() => text().includes("Open Roadmap"), "pending node");

	await click(button("Open Roadmap"));
	await until(
		() => text().includes("Couldn't create the page"),
		"create failure toast"
	);
	expect(opened).toEqual([]);
});
