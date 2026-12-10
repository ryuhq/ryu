// apps/desktop/src/lib/subagent-graph-view.ts
//
// The controls that float over the graph of the session nest, and the room
// they take. The zoom buttons sit in the lower left corner of the frame, the
// small map of the nest in the lower right one. The canvas is a map and keeps
// left and right in every language, so the corners do not swap in Arabic.
// The first view, the fit control and a box that takes the focus all keep the
// boxes out of those corners, so no control covers a box it was meant to show.

import {
	GRAPH_FRAME_PADDING,
	GRAPH_NODE_HEIGHT,
	GRAPH_NODE_WIDTH,
	GRAPH_READABLE_ZOOM,
	type GraphFrame,
	type GraphInsets,
	type GraphViewport,
	graphFitZoom,
	initialGraphViewport,
	isBoxInView,
	type SubagentGraphLayout,
} from "@/src/lib/subagent-graph-layout.ts";

/** The margin the canvas library keeps around a floating control. */
export const GRAPH_PANEL_MARGIN = 15;
/** The zoom buttons: one column of three 1.9rem buttons (`.workflow-controls`). */
export const GRAPH_CONTROLS_SIZE = { height: 92, width: 31 };
/** The map of the nest, kept small: the panel it lives in is small too. */
export const GRAPH_MINIMAP_SIZE = { height: 72, width: 112 };
/** Below this frame width the map would hide too much of the nest. */
export const GRAPH_MINIMAP_MIN_FRAME_WIDTH = 480;
/** Room kept between a control and the nearest box. */
const CONTROL_GAP = 8;

/** A rectangle in the frame, in screen pixels. */
export interface GraphRect {
	height: number;
	width: number;
	x: number;
	y: number;
}

/**
 * The room kept free on each side of the frame. The zoom buttons always keep
 * their column on the left. A nest that runs out of the frame also gives up a
 * band along the lower edge as tall as the zoom buttons or the map, because
 * such a nest is pushed down to the edge and its lowest boxes would slide under
 * them; a nest that fits is centred, so the column is enough.
 */
export function graphInsets(overflows: boolean): GraphInsets {
	const band = Math.max(GRAPH_CONTROLS_SIZE.height, GRAPH_MINIMAP_SIZE.height);
	return {
		bottom: overflows
			? GRAPH_PANEL_MARGIN + band + CONTROL_GAP
			: GRAPH_FRAME_PADDING,
		left: GRAPH_PANEL_MARGIN + GRAPH_CONTROLS_SIZE.width + CONTROL_GAP,
		right: GRAPH_FRAME_PADDING,
		top: GRAPH_FRAME_PADDING,
	};
}

/** Whether part of the nest is out of sight at a readable scale. */
export function graphOverflows(
	layout: SubagentGraphLayout,
	frame: GraphFrame
): boolean {
	return (
		layout.nodes.length > 0 &&
		graphFitZoom(layout, frame, graphInsets(false)) < GRAPH_READABLE_ZOOM
	);
}

/**
 * Whether the frame shows the map: only when part of the nest is out of
 * sight, and only in a frame wide enough to give the map its corner.
 */
export function showsGraphMinimap(
	layout: SubagentGraphLayout,
	frame: GraphFrame
): boolean {
	return (
		frame.width >= GRAPH_MINIMAP_MIN_FRAME_WIDTH &&
		graphOverflows(layout, frame)
	);
}

/**
 * The first view of the graph: the nest whole, or the readable scale around
 * the open thread, with every box it shows clear of the controls and the map.
 */
export function openingGraphViewport(
	layout: SubagentGraphLayout,
	frame: GraphFrame,
	focusId: string
): GraphViewport {
	return initialGraphViewport(
		layout,
		frame,
		focusId,
		graphInsets(graphOverflows(layout, frame))
	);
}

/** The padding the fit control keeps, in the form the canvas library takes. */
export function graphFitPadding(
	layout: SubagentGraphLayout,
	frame: GraphFrame
) {
	const insets = graphInsets(graphOverflows(layout, frame));
	return {
		bottom: `${insets.bottom}px`,
		left: `${insets.left}px`,
		right: `${insets.right}px`,
		top: `${insets.top}px`,
	} as const;
}

/** Where the zoom buttons and, when shown, the map sit in the frame. */
export function graphControlRects(
	frame: GraphFrame,
	minimap: boolean
): GraphRect[] {
	const controls = {
		...GRAPH_CONTROLS_SIZE,
		x: GRAPH_PANEL_MARGIN,
		y: frame.height - GRAPH_PANEL_MARGIN - GRAPH_CONTROLS_SIZE.height,
	};
	if (!minimap) {
		return [controls];
	}
	return [
		controls,
		{
			...GRAPH_MINIMAP_SIZE,
			x: frame.width - GRAPH_PANEL_MARGIN - GRAPH_MINIMAP_SIZE.width,
			y: frame.height - GRAPH_PANEL_MARGIN - GRAPH_MINIMAP_SIZE.height,
		},
	];
}

/** Whether two rectangles share any area. */
export function rectsOverlap(one: GraphRect, other: GraphRect): boolean {
	return (
		one.x < other.x + other.width &&
		other.x < one.x + one.width &&
		one.y < other.y + other.height &&
		other.y < one.y + one.height
	);
}

/** Where the box at `box` is drawn in the frame. */
export function boxRect(
	box: { x: number; y: number },
	viewport: GraphViewport
): GraphRect {
	return {
		height: GRAPH_NODE_HEIGHT * viewport.zoom,
		width: GRAPH_NODE_WIDTH * viewport.zoom,
		x: box.x * viewport.zoom + viewport.x,
		y: box.y * viewport.zoom + viewport.y,
	};
}

/** Whether the whole box lies in the frame and no control covers any of it. */
export function isBoxClear(
	box: { x: number; y: number },
	viewport: GraphViewport,
	frame: GraphFrame,
	minimap: boolean
): boolean {
	const drawn = boxRect(box, viewport);
	return (
		isBoxInView(box, viewport, frame) &&
		graphControlRects(frame, minimap).every(
			(control) => !rectsOverlap(drawn, control)
		)
	);
}
