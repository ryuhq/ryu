import { describe, expect, test } from "bun:test";
import type {
	SessionSummary,
	ThreadTreeNode,
} from "@/src/lib/api/hierarchy.ts";
import {
	GRAPH_GAP_X,
	GRAPH_GAP_Y,
	GRAPH_NODE_HEIGHT,
	GRAPH_NODE_WIDTH,
	GRAPH_READABLE_ZOOM,
	initialGraphViewport,
	isBoxInView,
	LIVE_REFRESH_MS,
	layoutSubagentGraph,
	SETTLED_REFRESH_MS,
	type SubagentGraphLayout,
	type SubagentGraphNode,
	sameThreadTree,
	subagentGraphNeighbor,
	subagentGraphState,
	treeRefreshDelay,
	withLocalRunStatus,
} from "./subagent-graph-layout.ts";
import { buildSubagentTree } from "./subagent-tree.ts";

function wire(
	id: string,
	parent: string | null,
	extra: Partial<SessionSummary> = {}
): ThreadTreeNode {
	return {
		conversation: {
			agent_id: null,
			id,
			message_count: 0,
			run_status: null,
			title: `Title ${id}`,
			updated_at: 1,
			...extra,
		},
		parent_id: parent,
	};
}

// root
//   a (running)
//     a1
//       a1x (failed)
//     a2
//   b (completed)
//   c
const NEST = [
	wire("root", null, { agent_id: "scout", thread_role: "main" }),
	wire("a", "root", { run_status: "running" }),
	wire("b", "root", { run_status: "completed" }),
	wire("c", "root"),
	wire("a1", "a"),
	wire("a2", "a"),
	wire("a1x", "a1", { run_status: "failed" }),
];

const STEP_X = GRAPH_NODE_WIDTH + GRAPH_GAP_X;
const STEP_Y = GRAPH_NODE_HEIGHT + GRAPH_GAP_Y;

function layout(
	nodes: ThreadTreeNode[] = NEST,
	collapsed: string[] = []
): SubagentGraphLayout {
	return layoutSubagentGraph(buildSubagentTree(nodes), new Set(collapsed));
}

function at(graph: SubagentGraphLayout, id: string): SubagentGraphNode {
	const found = graph.nodes.find((node) => node.id === id);
	if (!found) {
		throw new Error(`no box for ${id}`);
	}
	return found;
}

/** Whether any two boxes of the layout share canvas. */
function overlaps(graph: SubagentGraphLayout): boolean {
	return graph.nodes.some((one, index) =>
		graph.nodes
			.slice(index + 1)
			.some(
				(other) =>
					Math.abs(one.x - other.x) < GRAPH_NODE_WIDTH &&
					Math.abs(one.y - other.y) < GRAPH_NODE_HEIGHT
			)
	);
}

/** Whether every parent sits centred over its first and last child. */
function parentsCentred(graph: SubagentGraphLayout): boolean {
	return graph.nodes.every((parent) => {
		const children = graph.nodes.filter((node) => node.parentId === parent.id);
		if (children.length === 0) {
			return true;
		}
		const xs = children.map((child) => child.x);
		return parent.x === (Math.min(...xs) + Math.max(...xs)) / 2;
	});
}

describe("subagentGraphState", () => {
	test("maps every run status Core and the desktop know", () => {
		expect(subagentGraphState("running")).toBe("running");
		expect(subagentGraphState("awaiting_input")).toBe("waiting");
		expect(subagentGraphState("completed")).toBe("done");
		expect(subagentGraphState("failed")).toBe("failed");
		expect(subagentGraphState("interrupted")).toBe("interrupted");
	});

	test("a thread that never ran and an unknown status read as idle", () => {
		expect(subagentGraphState(null)).toBe("idle");
		expect(subagentGraphState("")).toBe("idle");
		expect(subagentGraphState("paused_by_policy")).toBe("idle");
		// A status named like an Object member is not a state.
		expect(subagentGraphState("constructor")).toBe("idle");
	});
});

describe("layoutSubagentGraph", () => {
	test("puts each level on its own row, top down", () => {
		const graph = layout();
		expect(graph.nodes.map((node) => node.id)).toEqual([
			"root",
			"a",
			"a1",
			"a1x",
			"a2",
			"b",
			"c",
		]);
		expect(at(graph, "root").y).toBe(0);
		expect(at(graph, "a").y).toBe(STEP_Y);
		expect(at(graph, "a1").y).toBe(2 * STEP_Y);
		expect(at(graph, "a1x").y).toBe(3 * STEP_Y);
		expect(at(graph, "a1x").depth).toBe(3);
		expect(graph.height).toBe(3 * STEP_Y + GRAPH_NODE_HEIGHT);
	});

	test("gives every leaf a column and centres parents over their children", () => {
		const graph = layout();
		// Leaves left to right: a1x, a2, b, c.
		expect(at(graph, "a1x").x).toBe(0);
		expect(at(graph, "a1").x).toBe(0);
		expect(at(graph, "a2").x).toBe(STEP_X);
		expect(at(graph, "a").x).toBe(STEP_X / 2);
		expect(at(graph, "b").x).toBe(2 * STEP_X);
		expect(at(graph, "c").x).toBe(3 * STEP_X);
		expect(at(graph, "root").x).toBe((STEP_X / 2 + 3 * STEP_X) / 2);
		expect(graph.width).toBe(3 * STEP_X + GRAPH_NODE_WIDTH);
		expect(parentsCentred(graph)).toBe(true);
		expect(overlaps(graph)).toBe(false);
	});

	test("draws one line from each parent to each session it spawned", () => {
		const graph = layout();
		expect(
			graph.edges.map((edge) => `${edge.source}>${edge.target}`).sort()
		).toEqual(["a1>a1x", "a>a1", "a>a2", "root>a", "root>b", "root>c"]);
		expect(new Set(graph.edges.map((edge) => edge.id)).size).toBe(6);
		for (const edge of graph.edges) {
			expect(at(graph, edge.target).parentId).toBe(edge.source);
			expect(at(graph, edge.target).y - at(graph, edge.source).y).toBe(STEP_Y);
		}
	});

	test("carries the state and the thread of every box", () => {
		const graph = layout();
		expect(at(graph, "a").state).toBe("running");
		expect(at(graph, "b").state).toBe("done");
		expect(at(graph, "a1x").state).toBe("failed");
		expect(at(graph, "c").state).toBe("idle");
		expect(at(graph, "root").node.agentId).toBe("scout");
		expect(at(graph, "root").hasChildren).toBe(true);
		expect(at(graph, "c").hasChildren).toBe(false);
	});

	test("a folded branch hides what is below it and gives its columns back", () => {
		const graph = layout(NEST, ["a"]);
		expect(graph.nodes.map((node) => node.id)).toEqual(["root", "a", "b", "c"]);
		expect(at(graph, "a").collapsed).toBe(true);
		expect(at(graph, "a").hiddenCount).toBe(3);
		expect(at(graph, "a").x).toBe(0);
		expect(at(graph, "b").x).toBe(STEP_X);
		expect(graph.edges).toHaveLength(3);
		expect(graph.width).toBe(2 * STEP_X + GRAPH_NODE_WIDTH);
		expect(graph.height).toBe(STEP_Y + GRAPH_NODE_HEIGHT);
		expect(parentsCentred(graph)).toBe(true);
	});

	test("folding a leaf or an unknown id changes nothing", () => {
		expect(layout(NEST, ["c", "not-here"])).toEqual(layout());
		expect(at(layout(NEST, ["c"]), "c").collapsed).toBe(false);
		expect(at(layout(), "a").hiddenCount).toBe(0);
	});

	test("a folded root is one box", () => {
		const graph = layout(NEST, ["root"]);
		expect(graph.nodes).toHaveLength(1);
		expect(graph.nodes[0]?.hiddenCount).toBe(6);
		expect(graph.edges).toEqual([]);
		expect(graph.width).toBe(GRAPH_NODE_WIDTH);
		expect(graph.height).toBe(GRAPH_NODE_HEIGHT);
	});

	test("a deep chain is one column", () => {
		const chain = [wire("n0", null)];
		for (let index = 1; index < 40; index += 1) {
			chain.push(wire(`n${index}`, `n${index - 1}`));
		}
		const graph = layout(chain);
		expect(graph.nodes).toHaveLength(40);
		expect(graph.nodes.every((node) => node.x === 0)).toBe(true);
		expect(graph.width).toBe(GRAPH_NODE_WIDTH);
		expect(graph.height).toBe(39 * STEP_Y + GRAPH_NODE_HEIGHT);
		expect(overlaps(graph)).toBe(false);
	});

	test("a wide level never overlaps", () => {
		const wide = [wire("top", null)];
		for (let index = 0; index < 60; index += 1) {
			wide.push(wire(`s${index}`, "top"));
		}
		const graph = layout(wide);
		expect(graph.width).toBe(59 * STEP_X + GRAPH_NODE_WIDTH);
		expect(at(graph, "top").x).toBe((59 * STEP_X) / 2);
		expect(overlaps(graph)).toBe(false);
		expect(parentsCentred(graph)).toBe(true);
	});

	test("an uneven tree of 500 threads keeps both rules", () => {
		const big = [wire("t0", null)];
		for (let index = 1; index < 500; index += 1) {
			// A fixed, uneven spread of parents: wide in places, deep in others.
			big.push(wire(`t${index}`, `t${((index * 7919 + 13) % 257) % index}`));
		}
		const graph = layout(big);
		expect(graph.nodes).toHaveLength(500);
		expect(graph.edges).toHaveLength(499);
		expect(overlaps(graph)).toBe(false);
		expect(parentsCentred(graph)).toBe(true);
	});

	test("several roots stand side by side", () => {
		const graph = layout([
			wire("mine", null),
			wire("below", "mine"),
			wire("orphan", "not-sent"),
		]);
		expect(at(graph, "mine").y).toBe(0);
		expect(at(graph, "orphan").y).toBe(0);
		expect(at(graph, "orphan").x).toBe(STEP_X);
		expect(at(graph, "orphan").parentId).toBeNull();
		expect(overlaps(graph)).toBe(false);
	});

	test("an empty tree is an empty picture", () => {
		expect(layoutSubagentGraph([])).toEqual({
			edges: [],
			height: 0,
			nodes: [],
			width: 0,
		});
	});
});

describe("subagentGraphNeighbor", () => {
	const graph = layout();

	test("up is the parent and down the first session below", () => {
		expect(subagentGraphNeighbor(graph, "a1", "up")).toBe("a");
		expect(subagentGraphNeighbor(graph, "root", "up")).toBeNull();
		expect(subagentGraphNeighbor(graph, "root", "down")).toBe("a");
		expect(subagentGraphNeighbor(graph, "a", "down")).toBe("a1");
		expect(subagentGraphNeighbor(graph, "c", "down")).toBeNull();
	});

	test("left and right follow the row, also across parents", () => {
		expect(subagentGraphNeighbor(graph, "a", "right")).toBe("b");
		expect(subagentGraphNeighbor(graph, "b", "right")).toBe("c");
		expect(subagentGraphNeighbor(graph, "c", "right")).toBeNull();
		expect(subagentGraphNeighbor(graph, "c", "left")).toBe("b");
		expect(subagentGraphNeighbor(graph, "a", "left")).toBeNull();
		expect(subagentGraphNeighbor(graph, "a1", "right")).toBe("a2");
		const cousins = layout([
			wire("top", null),
			wire("l", "top"),
			wire("r", "top"),
			wire("l1", "l"),
			wire("r1", "r"),
		]);
		expect(subagentGraphNeighbor(cousins, "l1", "right")).toBe("r1");
		expect(subagentGraphNeighbor(cousins, "r1", "left")).toBe("l1");
	});

	test("first and last are the ends of the nest", () => {
		expect(subagentGraphNeighbor(graph, "a2", "first")).toBe("root");
		expect(subagentGraphNeighbor(graph, "a2", "last")).toBe("c");
	});

	test("a folded branch has nothing below it, and an unknown box leads nowhere", () => {
		expect(subagentGraphNeighbor(layout(NEST, ["a"]), "a", "down")).toBeNull();
		expect(subagentGraphNeighbor(graph, "not-here", "up")).toBeNull();
		expect(subagentGraphNeighbor(graph, "not-here", "left")).toBeNull();
	});
});

describe("withLocalRunStatus", () => {
	test("takes the desktop's status when it is at least as new", () => {
		const rows = withLocalRunStatus(
			[
				wire("a", null, { run_status: "running", updated_at: 10 }),
				wire("b", "a", { run_status: "running", updated_at: 10 }),
				wire("c", "a", { run_status: null, updated_at: 10 }),
			],
			[
				{ id: "a", runStatus: "awaiting_input", updatedAt: 10 },
				{ id: "b", runStatus: "completed", updatedAt: 12 },
				{ id: "c", runStatus: "running", updatedAt: 11 },
			]
		);
		expect(rows.map((row) => row.conversation.run_status)).toEqual([
			"awaiting_input",
			"completed",
			"running",
		]);
		expect(rows.map((row) => row.parent_id)).toEqual([null, "a", "a"]);
	});

	test("keeps Core's row when the desktop is older, silent or agrees", () => {
		const nodes = [
			wire("a", null, { run_status: "completed", updated_at: 20 }),
			wire("b", "a", { run_status: "failed", updated_at: 20 }),
			wire("c", "a", { run_status: "running", updated_at: 20 }),
			wire("d", "a", { run_status: "running", updated_at: 20 }),
		];
		const rows = withLocalRunStatus(nodes, [
			{ id: "a", runStatus: "running", updatedAt: 19 },
			{ id: "b", updatedAt: 30 },
			{ id: "c", runStatus: "running", updatedAt: 30 },
			{ id: "elsewhere", runStatus: "failed", updatedAt: 30 },
		]);
		expect(rows).toEqual(nodes);
		// An untouched row is the same object, so nothing redraws for it.
		expect(rows.every((row, index) => row === nodes[index])).toBe(true);
	});

	test("does not change the rows it was given", () => {
		const nodes = [wire("a", null, { run_status: "running", updated_at: 1 })];
		withLocalRunStatus(nodes, [{ id: "a", runStatus: "failed", updatedAt: 2 }]);
		expect(nodes[0]?.conversation.run_status).toBe("running");
	});
});

describe("treeRefreshDelay", () => {
	test("is short while a thread runs or waits, long once all settled", () => {
		expect(treeRefreshDelay(NEST)).toBe(LIVE_REFRESH_MS);
		expect(
			treeRefreshDelay([wire("a", null, { run_status: "awaiting_input" })])
		).toBe(LIVE_REFRESH_MS);
		expect(
			treeRefreshDelay([
				wire("a", null, { run_status: "completed" }),
				wire("b", "a", { run_status: "failed" }),
				wire("c", "a"),
			])
		).toBe(SETTLED_REFRESH_MS);
		expect(treeRefreshDelay([])).toBe(SETTLED_REFRESH_MS);
		expect(LIVE_REFRESH_MS).toBeLessThan(SETTLED_REFRESH_MS);
	});
});

describe("initialGraphViewport", () => {
	const frame = { height: 448, width: 704 };

	test("shows a small nest whole and centred, never enlarged", () => {
		const graph = layout([
			wire("top", null),
			wire("l", "top"),
			wire("r", "top"),
		]);
		const view = initialGraphViewport(graph, frame, "l");
		expect(view.zoom).toBe(1);
		expect(view.x).toBe((frame.width - graph.width) / 2);
		expect(view.y).toBe((frame.height - graph.height) / 2);
		for (const box of graph.nodes) {
			expect(isBoxInView(box, view, frame)).toBe(true);
		}
	});

	test("shrinks a nest that fits at a readable scale", () => {
		const graph = layout();
		const view = initialGraphViewport(graph, frame, "root");
		expect(view.zoom).toBeLessThan(1);
		expect(view.zoom).toBeGreaterThanOrEqual(GRAPH_READABLE_ZOOM);
		for (const box of graph.nodes) {
			expect(isBoxInView(box, view, frame)).toBe(true);
		}
	});

	test("opens a wide nest at the readable scale around the open thread", () => {
		const wide = [wire("top", null)];
		for (let index = 0; index < 60; index += 1) {
			wide.push(wire(`s${index}`, "top"));
		}
		const graph = layout(wide);
		for (const focus of ["s0", "s30", "s59", "top"]) {
			const view = initialGraphViewport(graph, frame, focus);
			expect(view.zoom).toBe(GRAPH_READABLE_ZOOM);
			expect(isBoxInView(at(graph, focus), view, frame)).toBe(true);
			// No edge of the picture leaves a gap wider than the padding.
			expect(view.x).toBeLessThanOrEqual(24);
			expect(view.x + graph.width * view.zoom).toBeGreaterThanOrEqual(
				frame.width - 24
			);
		}
	});

	test("opens a deep nest around the open thread, and at the top without one", () => {
		const chain = [wire("n0", null)];
		for (let index = 1; index < 40; index += 1) {
			chain.push(wire(`n${index}`, `n${index - 1}`));
		}
		const graph = layout(chain);
		const view = initialGraphViewport(graph, frame, "n39");
		expect(view.zoom).toBe(GRAPH_READABLE_ZOOM);
		expect(isBoxInView(at(graph, "n39"), view, frame)).toBe(true);
		expect(isBoxInView(at(graph, "n0"), view, frame)).toBe(false);
		// The one column stays in the middle of the frame.
		expect(view.x).toBe((frame.width - graph.width * view.zoom) / 2);
		const lost = initialGraphViewport(graph, frame, "not-drawn");
		expect(isBoxInView(at(graph, "n0"), lost, frame)).toBe(true);
	});

	test("an empty picture or a frame without size gets the plain view", () => {
		const plain = { x: 0, y: 0, zoom: 1 };
		expect(initialGraphViewport(layoutSubagentGraph([]), frame, "a")).toEqual(
			plain
		);
		expect(
			initialGraphViewport(layout(), { height: 0, width: 0 }, "a")
		).toEqual(plain);
	});
});

describe("isBoxInView", () => {
	const frame = { height: 300, width: 400 };

	test("is true only for a box that lies in the frame whole", () => {
		const view = { x: 0, y: 0, zoom: 1 };
		expect(isBoxInView({ x: 0, y: 0 }, view, frame)).toBe(true);
		expect(
			isBoxInView(
				{ x: 400 - GRAPH_NODE_WIDTH, y: 300 - GRAPH_NODE_HEIGHT },
				view,
				frame
			)
		).toBe(true);
		expect(isBoxInView({ x: -1, y: 0 }, view, frame)).toBe(false);
		expect(isBoxInView({ x: 0, y: -1 }, view, frame)).toBe(false);
		expect(isBoxInView({ x: 401 - GRAPH_NODE_WIDTH, y: 0 }, view, frame)).toBe(
			false
		);
		expect(isBoxInView({ x: 0, y: 301 - GRAPH_NODE_HEIGHT }, view, frame)).toBe(
			false
		);
	});

	test("follows the pan and the scale of the canvas", () => {
		expect(
			isBoxInView({ x: 1000, y: 1000 }, { x: -1000, y: -1000, zoom: 1 }, frame)
		).toBe(true);
		expect(isBoxInView({ x: 300, y: 0 }, { x: 0, y: 0, zoom: 1 }, frame)).toBe(
			false
		);
		expect(
			isBoxInView({ x: 300, y: 0 }, { x: 0, y: 0, zoom: 0.5 }, frame)
		).toBe(true);
	});
});

describe("sameThreadTree", () => {
	const tree = (nodes: ThreadTreeNode[], truncated = false) => ({
		nodes,
		truncated,
	});

	test("is true for two answers that show the same nest", () => {
		expect(
			sameThreadTree(tree(NEST), tree(NEST.map((node) => ({ ...node }))))
		).toBe(true);
		expect(sameThreadTree(tree([]), tree([]))).toBe(true);
		// A missing parent link and a null one are the same root.
		expect(
			sameThreadTree(
				tree([{ conversation: wire("root", null).conversation }]),
				tree([wire("root", null)])
			)
		).toBe(true);
	});

	test("is false when a thread came, went, moved or changed", () => {
		const first = wire("a", null, { run_status: "running" });
		const second = wire("b", "a");
		const base = [first, second];
		const changed: ThreadTreeNode[][] = [
			[first, second, wire("c", "a")],
			[first],
			[first, wire("b", null)],
			[wire("a", null, { run_status: "completed" }), second],
			[first, wire("b", "a", { title: "Renamed" })],
			[first, wire("b", "a", { agent_id: "quill" })],
			[first, wire("b", "a", { updated_at: 2 })],
			[first, wire("other", "a")],
		];
		for (const nodes of changed) {
			expect(sameThreadTree(tree(base), tree(nodes))).toBe(false);
		}
		expect(sameThreadTree(tree(base), tree(base, true))).toBe(false);
	});
});
