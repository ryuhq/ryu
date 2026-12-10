import { describe, expect, test } from "bun:test";
import type {
	SessionSummary,
	ThreadTreeNode,
} from "@/src/lib/api/hierarchy.ts";
import {
	GRAPH_NODE_WIDTH,
	GRAPH_READABLE_ZOOM,
	initialGraphViewport,
	layoutSubagentGraph,
	type SubagentGraphLayout,
	subagentGraphNeighbor,
} from "./subagent-graph-layout.ts";
import {
	boxRect,
	GRAPH_MINIMAP_SIZE,
	graphControlRects,
	graphFitPadding,
	graphInsets,
	graphOverflows,
	isBoxClear,
	openingGraphViewport,
	rectsOverlap,
	showsGraphMinimap,
} from "./subagent-graph-view.ts";
import { buildSubagentTree } from "./subagent-tree.ts";

function wire(id: string, parent: string | null): ThreadTreeNode {
	const conversation: SessionSummary = {
		agent_id: null,
		id,
		message_count: 0,
		run_status: null,
		title: `Title ${id}`,
		updated_at: 1,
	};
	return { conversation, parent_id: parent };
}

function layout(nodes: ThreadTreeNode[]): SubagentGraphLayout {
	return layoutSubagentGraph(buildSubagentTree(nodes, () => undefined));
}

/** The story's nest: a chain of `depth` sessions under the root, three more
 *  beside the deepest one, and `wide` sessions straight under the root. */
function storyNest(depth: number, wide: number): SubagentGraphLayout {
	const nodes = [wire("scout", null), wire("triage", "scout")];
	for (let index = 1; index <= depth; index += 1) {
		nodes.push(
			wire(`session-${index}`, index === 1 ? "scout" : `session-${index - 1}`)
		);
	}
	for (const id of ["macos", "docs", "changelog"]) {
		nodes.push(wire(id, `session-${depth - 1}`));
	}
	for (let index = 1; index <= wide; index += 1) {
		nodes.push(wire(`wide-${index}`, "scout"));
	}
	return layout(nodes);
}

const PANEL = { height: 448, width: 704 };
const PHONE = { height: 448, width: 322 };

/** The open box and the boxes the arrow keys reach from it in one press. */
function neighbours(graph: SubagentGraphLayout, id: string): string[] {
	const moves = ["up", "down", "left", "right"] as const;
	return moves
		.map((move) => subagentGraphNeighbor(graph, id, move))
		.filter((next): next is string => next !== null && next !== id);
}

describe("the map of the nest", () => {
	test("is small beside the panel", () => {
		expect(GRAPH_MINIMAP_SIZE.width).toBeLessThanOrEqual(PANEL.width / 6);
		expect(GRAPH_MINIMAP_SIZE.height).toBeLessThanOrEqual(PANEL.height / 6);
	});

	test("appears only when part of the nest is out of sight", () => {
		const small = layout([wire("top", null), wire("a", "top")]);
		expect(showsGraphMinimap(small, PANEL)).toBe(false);
		expect(showsGraphMinimap(storyNest(5, 12), PANEL)).toBe(true);
		expect(showsGraphMinimap(storyNest(7, 0), PANEL)).toBe(true);
		expect(showsGraphMinimap(layout([]), PANEL)).toBe(false);
	});

	test("is left out of a frame too narrow for it", () => {
		expect(showsGraphMinimap(storyNest(5, 12), PHONE)).toBe(false);
	});
});

describe("the controls keep their corners free", () => {
	test("the zoom buttons sit lower left and the map lower right", () => {
		const [controls, map] = graphControlRects(PANEL, true);
		expect(controls?.x).toBeLessThan(PANEL.width / 2);
		expect(map?.x).toBeGreaterThan(PANEL.width / 2);
		for (const rect of [controls, map]) {
			expect((rect?.y ?? 0) + (rect?.height ?? 0)).toBeLessThan(PANEL.height);
		}
		expect(graphControlRects(PANEL, false)).toHaveLength(1);
	});

	test("the fit control keeps the same room as the first view", () => {
		const insets = graphInsets(true);
		expect(graphFitPadding(storyNest(5, 12), PANEL)).toEqual({
			bottom: `${insets.bottom}px`,
			left: `${insets.left}px`,
			right: `${insets.right}px`,
			top: `${insets.top}px`,
		});
		expect(insets.bottom).toBeGreaterThan(graphInsets(false).bottom);
		const small = layout([wire("top", null), wire("a", "top")]);
		expect(graphOverflows(small, PANEL)).toBe(false);
		expect(graphFitPadding(small, PANEL).bottom).toBe(
			`${graphInsets(false).bottom}px`
		);
	});

	test("the first view clears the open thread and its neighbours in a wide nest", () => {
		const graph = storyNest(5, 12);
		for (const focus of graph.nodes.map((node) => node.id)) {
			const view = openingGraphViewport(graph, PANEL, focus);
			expect(view.zoom).toBe(GRAPH_READABLE_ZOOM);
			const open = graph.nodes.find((node) => node.id === focus);
			expect(open && isBoxClear(open, view, PANEL, true)).toBe(true);
			for (const id of neighbours(graph, focus)) {
				const placed = graph.nodes.find((node) => node.id === id);
				const drawn = placed ? boxRect(placed, view) : null;
				for (const control of graphControlRects(PANEL, true)) {
					expect(drawn && rectsOverlap(drawn, control)).toBe(false);
				}
			}
		}
	});

	test("the first view clears the open thread and its neighbours in a deep nest and on a phone", () => {
		for (const [graph, frame] of [
			[storyNest(7, 0), PANEL],
			[storyNest(3, 0), PHONE],
			[storyNest(5, 12), PHONE],
		] as const) {
			const minimap = showsGraphMinimap(graph, frame);
			for (const node of graph.nodes) {
				const view = openingGraphViewport(graph, frame, node.id);
				expect(isBoxClear(node, view, frame, minimap)).toBe(true);
				for (const id of neighbours(graph, node.id)) {
					const placed = graph.nodes.find((item) => item.id === id);
					const drawn = placed ? boxRect(placed, view) : null;
					for (const control of graphControlRects(frame, minimap)) {
						expect(drawn && rectsOverlap(drawn, control)).toBe(false);
					}
				}
			}
		}
	});

	test("without the room kept, the map covered a box beside the open thread", () => {
		// The first view before the map had its corner: the story's wide nest,
		// opened on its deepest session, with the library's 200 by 150 map.
		const graph = storyNest(5, 12);
		const view = initialGraphViewport(graph, PANEL, "session-5");
		const oldMap = {
			height: 150,
			width: 200,
			x: PANEL.width - 15 - 200,
			y: PANEL.height - 15 - 150,
		};
		const covered = graph.nodes.filter((node) =>
			rectsOverlap(boxRect(node, view), oldMap)
		);
		expect(covered.length).toBeGreaterThan(0);
		const after = openingGraphViewport(graph, PANEL, "session-5");
		const [, map] = graphControlRects(PANEL, true);
		for (const id of ["session-5", ...neighbours(graph, "session-5")]) {
			const placed = graph.nodes.find((node) => node.id === id);
			expect(
				placed && map ? rectsOverlap(boxRect(placed, after), map) : true
			).toBe(false);
		}
	});

	test("a box under a control is not clear, one in the open is", () => {
		const view = { x: 0, y: 0, zoom: 1 };
		const [controls] = graphControlRects(PANEL, false);
		const under = { x: controls?.x ?? 0, y: (controls?.y ?? 0) - 10 };
		expect(isBoxClear(under, view, PANEL, false)).toBe(false);
		expect(isBoxClear({ x: 200, y: 100 }, view, PANEL, false)).toBe(true);
		const outside = { x: PANEL.width - GRAPH_NODE_WIDTH / 2, y: 100 };
		expect(isBoxClear(outside, view, PANEL, false)).toBe(false);
	});
});
