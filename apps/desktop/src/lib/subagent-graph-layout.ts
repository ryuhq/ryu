// apps/desktop/src/lib/subagent-graph-layout.ts
//
// The session nest as a picture read top down: where each thread of the tree
// built by `subagent-tree.ts` sits on a canvas, which lines join a thread to
// the sessions it spawned, and where the arrow keys lead from one box to the
// next. Pure data in, pure data out, so the graph view only has to draw it.
//
// The layout is a small tidy tree. Every box has the same size; a thread with
// nothing below it (or with its branch folded) takes the next free column of
// its own, and a thread with sessions below it sits centred over the first and
// the last of them. Two boxes therefore never overlap, whatever the shape of
// the tree. A folded branch gives its columns back, which is what keeps a wide
// or deep nest readable.

import type { ThreadTree, ThreadTreeNode } from "@/src/lib/api/hierarchy.ts";
import type { SubagentTreeNode } from "@/src/lib/subagent-tree.ts";

/** The size of one box, in canvas pixels. */
export const GRAPH_NODE_WIDTH = 208;
export const GRAPH_NODE_HEIGHT = 76;
/** The free space between two boxes side by side, and between two levels. */
export const GRAPH_GAP_X = 24;
export const GRAPH_GAP_Y = 56;

const STEP_X = GRAPH_NODE_WIDTH + GRAPH_GAP_X;
const STEP_Y = GRAPH_NODE_HEIGHT + GRAPH_GAP_Y;

/** What a box says about its thread's run. */
export type SubagentGraphState =
	| "done"
	| "failed"
	| "idle"
	| "interrupted"
	| "running"
	| "waiting";

const STATE_BY_STATUS = new Map<string, SubagentGraphState>([
	["awaiting_input", "waiting"],
	["completed", "done"],
	["failed", "failed"],
	["interrupted", "interrupted"],
	["running", "running"],
]);

/**
 * The state a run status stands for. A thread that never ran, and a status
 * this desktop does not know yet, both read as idle.
 */
export function subagentGraphState(status: string | null): SubagentGraphState {
	return (status ? STATE_BY_STATUS.get(status) : undefined) ?? "idle";
}

/** Whether a thread in this state can still change without the user. */
export function isLiveGraphState(state: SubagentGraphState): boolean {
	return state === "running" || state === "waiting";
}

export interface SubagentGraphNode {
	/** True while the sessions below this thread are folded away. */
	collapsed: boolean;
	/** 0 for a root, 1 for what it spawned, and so on. */
	depth: number;
	hasChildren: boolean;
	/** How many threads a folded branch hides. 0 for an open branch or a leaf. */
	hiddenCount: number;
	id: string;
	node: SubagentTreeNode;
	/** The box above this one, or null for a root. */
	parentId: string | null;
	state: SubagentGraphState;
	/** The left and top edge of the box. */
	x: number;
	y: number;
}

export interface SubagentGraphEdge {
	id: string;
	/** The parent thread. */
	source: string;
	/** The session it spawned. */
	target: string;
}

export interface SubagentGraphLayout {
	edges: SubagentGraphEdge[];
	height: number;
	/** Parents come before their children, siblings in the order Core sent. */
	nodes: SubagentGraphNode[];
	width: number;
}

/** Every thread below `node`, at any depth. */
function countBelow(node: SubagentTreeNode): number {
	let count = 0;
	for (const child of node.children) {
		count += 1 + countBelow(child);
	}
	return count;
}

/**
 * Lay the nest out top down. The children of a thread in `collapsed` are left
 * out and counted on the thread instead.
 */
export function layoutSubagentGraph(
	roots: readonly SubagentTreeNode[],
	collapsed: ReadonlySet<string> = new Set()
): SubagentGraphLayout {
	const nodes: SubagentGraphNode[] = [];
	const edges: SubagentGraphEdge[] = [];
	let column = 0;
	let deepest = 0;

	const place = (
		node: SubagentTreeNode,
		depth: number,
		parentId: string | null
	): number => {
		const hasChildren = node.children.length > 0;
		const folded = hasChildren && collapsed.has(node.id);
		const placed: SubagentGraphNode = {
			collapsed: folded,
			depth,
			hasChildren,
			hiddenCount: folded ? countBelow(node) : 0,
			id: node.id,
			node,
			parentId,
			state: subagentGraphState(node.status),
			x: 0,
			y: depth * STEP_Y,
		};
		nodes.push(placed);
		deepest = Math.max(deepest, depth);
		if (hasChildren && !folded) {
			const columns = node.children.map((child) => {
				edges.push({
					id: `${node.id}>${child.id}`,
					source: node.id,
					target: child.id,
				});
				return place(child, depth + 1, node.id);
			});
			placed.x = ((columns[0] ?? 0) + (columns.at(-1) ?? 0)) / 2;
		} else {
			placed.x = column * STEP_X;
			column += 1;
		}
		return placed.x;
	};

	for (const root of roots) {
		place(root, 0, null);
	}
	if (nodes.length === 0) {
		return { edges, height: 0, nodes, width: 0 };
	}
	return {
		edges,
		height: deepest * STEP_Y + GRAPH_NODE_HEIGHT,
		nodes,
		width: (column - 1) * STEP_X + GRAPH_NODE_WIDTH,
	};
}

/** Where a key takes the focus from a box. */
export type SubagentGraphMove =
	| "down"
	| "first"
	| "last"
	| "left"
	| "right"
	| "up";

/**
 * The box a move leads to, or null when there is none that way. Up is the
 * parent, down the first session below, left and right the nearest box on the
 * same level (also across parents, as the eye reads the row), first the top of
 * the nest and last its final box.
 */
export function subagentGraphNeighbor(
	layout: SubagentGraphLayout,
	id: string,
	move: SubagentGraphMove
): string | null {
	const { nodes } = layout;
	if (move === "first") {
		return nodes[0]?.id ?? null;
	}
	if (move === "last") {
		return nodes.at(-1)?.id ?? null;
	}
	const from = nodes.find((node) => node.id === id);
	if (!from) {
		return null;
	}
	if (move === "up") {
		return from.parentId;
	}
	if (move === "down") {
		return nodes.find((node) => node.parentId === id)?.id ?? null;
	}
	const side = move === "left" ? -1 : 1;
	let nearest: SubagentGraphNode | null = null;
	for (const node of nodes) {
		const ahead = (node.x - from.x) * side;
		if (
			node.depth === from.depth &&
			ahead > 0 &&
			(nearest === null || ahead < (nearest.x - from.x) * side)
		) {
			nearest = node;
		}
	}
	return nearest?.id ?? null;
}

/** Where the canvas sits in its frame: the offset of its origin, and the scale. */
export interface GraphViewport {
	x: number;
	y: number;
	zoom: number;
}

/** The frame the picture is shown in, in screen pixels. */
export interface GraphFrame {
	height: number;
	width: number;
}

/** The furthest the picture zooms out and in. */
export const GRAPH_MIN_ZOOM = 0.1;
export const GRAPH_MAX_ZOOM = 1.5;
/** Below this scale the labels of a box are too small to read. */
export const GRAPH_READABLE_ZOOM = 0.75;
/** Free space kept between the picture and the edge of its frame. */
export const GRAPH_FRAME_PADDING = 24;

/**
 * The room kept free on each side of the frame: the padding, or more where a
 * control floats over the canvas (`subagent-graph-view.ts`).
 */
export interface GraphInsets {
	bottom: number;
	left: number;
	right: number;
	top: number;
}

const PADDING_ONLY: GraphInsets = {
	bottom: GRAPH_FRAME_PADDING,
	left: GRAPH_FRAME_PADDING,
	right: GRAPH_FRAME_PADDING,
	top: GRAPH_FRAME_PADDING,
};

/**
 * The offset of one axis: a picture that fits between the insets is centred
 * there, one that does not keeps the wanted offset as long as no edge of it
 * leaves a gap inside the insets.
 */
function axisOffset(
	wanted: number,
	frame: number,
	extent: number,
	before: number,
	after: number
): number {
	if (extent + before + after <= frame) {
		return before + (frame - before - after - extent) / 2;
	}
	return Math.min(before, Math.max(frame - after - extent, wanted));
}

/** The scale that shows the whole nest between the insets, never above 1. */
export function graphFitZoom(
	layout: SubagentGraphLayout,
	frame: GraphFrame,
	insets: GraphInsets = PADDING_ONLY
): number {
	return Math.min(
		(frame.width - insets.left - insets.right) / layout.width,
		(frame.height - insets.top - insets.bottom) / layout.height,
		1
	);
}

/**
 * The first view of the picture. A nest that fits the frame at a readable
 * scale is shown whole and centred, never enlarged. A larger one opens at the
 * readable scale around the box of `focusId` (the open thread), or around the
 * top of the nest when that box is folded away; the rest is a pan or the fit
 * control away. Nothing is placed inside `insets`, where the controls float.
 */
export function initialGraphViewport(
	layout: SubagentGraphLayout,
	frame: GraphFrame,
	focusId: string,
	insets: GraphInsets = PADDING_ONLY
): GraphViewport {
	if (layout.nodes.length === 0 || frame.width <= 0 || frame.height <= 0) {
		return { x: 0, y: 0, zoom: 1 };
	}
	const zoom = Math.max(
		graphFitZoom(layout, frame, insets),
		GRAPH_READABLE_ZOOM
	);
	const focus =
		layout.nodes.find((node) => node.id === focusId) ?? layout.nodes[0];
	const centreX = (focus?.x ?? 0) + GRAPH_NODE_WIDTH / 2;
	const centreY = (focus?.y ?? 0) + GRAPH_NODE_HEIGHT / 2;
	const middleX = (insets.left + frame.width - insets.right) / 2;
	const middleY = (insets.top + frame.height - insets.bottom) / 2;
	return {
		x: axisOffset(
			middleX - centreX * zoom,
			frame.width,
			layout.width * zoom,
			insets.left,
			insets.right
		),
		y: axisOffset(
			middleY - centreY * zoom,
			frame.height,
			layout.height * zoom,
			insets.top,
			insets.bottom
		),
		zoom,
	};
}

/** Whether the whole box of a thread lies inside the frame. */
export function isBoxInView(
	box: { x: number; y: number },
	viewport: GraphViewport,
	frame: GraphFrame
): boolean {
	const left = box.x * viewport.zoom + viewport.x;
	const top = box.y * viewport.zoom + viewport.y;
	return (
		left >= 0 &&
		top >= 0 &&
		left + GRAPH_NODE_WIDTH * viewport.zoom <= frame.width &&
		top + GRAPH_NODE_HEIGHT * viewport.zoom <= frame.height
	);
}

/** The part of a local conversation the fresher status is read from. */
export interface LocalRunStatus {
	id: string;
	runStatus?: string;
	updatedAt: number;
}

/**
 * Core's rows with the run status this desktop already holds for a thread,
 * where that is at least as new as the row. The desktop hears of a turn as it
 * happens, and it alone tells a run that waits for the user ("awaiting_input")
 * from one that works: Core's tree reports both as running.
 */
export function withLocalRunStatus(
	nodes: readonly ThreadTreeNode[],
	conversations: readonly LocalRunStatus[]
): ThreadTreeNode[] {
	const local = new Map(conversations.map((item) => [item.id, item]));
	return nodes.map((node) => {
		const known = local.get(node.conversation.id);
		if (
			!known?.runStatus ||
			known.runStatus === node.conversation.run_status ||
			known.updatedAt < node.conversation.updated_at
		) {
			return node;
		}
		return {
			...node,
			conversation: { ...node.conversation, run_status: known.runStatus },
		};
	});
}

/** How often an open Sessions panel asks Core for the tree again. */
export const LIVE_REFRESH_MS = 4000;
export const SETTLED_REFRESH_MS = 20_000;

/**
 * The wait before the next reload of the tree: short while a thread of the
 * nest runs or waits, long once every thread has settled (a settled thread can
 * still spawn a session when the user sends it a new message).
 */
export function treeRefreshDelay(nodes: readonly ThreadTreeNode[]): number {
	const live = nodes.some((node) =>
		isLiveGraphState(subagentGraphState(node.conversation.run_status))
	);
	return live ? LIVE_REFRESH_MS : SETTLED_REFRESH_MS;
}

/**
 * Whether two answers of the tree route show the same nest: the same threads
 * under the same parents, with the same title, agent, status and last
 * activity. A reload that changed nothing then redraws nothing.
 */
export function sameThreadTree(one: ThreadTree, other: ThreadTree): boolean {
	if (
		one.truncated !== other.truncated ||
		one.nodes.length !== other.nodes.length
	) {
		return false;
	}
	return one.nodes.every((node, index) => {
		const match = other.nodes[index];
		return (
			match !== undefined &&
			(node.parent_id ?? null) === (match.parent_id ?? null) &&
			node.conversation.id === match.conversation.id &&
			node.conversation.run_status === match.conversation.run_status &&
			node.conversation.title === match.conversation.title &&
			node.conversation.agent_id === match.conversation.agent_id &&
			node.conversation.updated_at === match.conversation.updated_at
		);
	});
}
