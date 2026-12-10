// apps/desktop/src/components/chat/ThreadTreeGraph.tsx
//
// The nest a thread sits in as a picture read top down: the root thread at the
// top, a line from each thread to every session it spawned, one box per
// thread. It is the second view of the Sessions panel, beside the indented
// list (`ThreadTreeList`), and it draws the same tree.
//   - a box shows the title, the agent and the run state of its thread, and
//     opens that thread;
//   - the box of the open thread is marked;
//   - a thread with sessions below it has a control on its lower edge that
//     folds the branch away (the box then says how many threads it hides) and
//     brings it back;
//   - the canvas pans by dragging, zooms with the wheel or the controls, and
//     the fit control shows the whole nest again; a small map of the nest
//     appears when part of it is out of sight (`subagent-graph-view.ts`),
//     and neither the controls nor the map cover a box the graph opens on.
// Keyboard: one box takes Tab. From it ArrowUp goes to the parent, ArrowDown to
// the first session below (and unfolds a folded branch first), ArrowLeft and
// ArrowRight to the box beside it on the same level, Home and End to the ends
// of the nest. Enter or Space opens the thread. Tab moves on to the fold
// control of the same box. A box that takes the focus outside the frame is
// brought into view.
//
// The canvas is a map, so it keeps left and right as they are in every
// language; only the text inside a box follows the reading direction.

import { MinusSignIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useReactFlowAriaLabels } from "@ryu/blocks/desktop/react-flow-labels.ts";
import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { useDirection } from "@ryu/ui/components/direction.tsx";
import { cn } from "@ryu/ui/lib/utils.ts";
import {
	Background,
	Controls,
	type Edge,
	Handle,
	MiniMap,
	type Node,
	type NodeProps,
	type NodeTypes,
	Position,
	ReactFlow,
	type ReactFlowInstance,
} from "@xyflow/react";
import {
	createContext,
	type KeyboardEvent,
	useContext,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { conversationRunStatusMeta } from "@/src/lib/conversation-run-status.ts";
import {
	GRAPH_MAX_ZOOM,
	GRAPH_MIN_ZOOM,
	GRAPH_NODE_HEIGHT,
	GRAPH_NODE_WIDTH,
	type GraphFrame,
	layoutSubagentGraph,
	type SubagentGraphMove,
	type SubagentGraphNode,
	type SubagentGraphState,
	subagentGraphNeighbor,
} from "@/src/lib/subagent-graph-layout.ts";
import {
	GRAPH_MINIMAP_SIZE,
	graphFitPadding,
	isBoxClear,
	openingGraphViewport,
	showsGraphMinimap,
} from "@/src/lib/subagent-graph-view.ts";
import type { SubagentTreeNode } from "@/src/lib/subagent-tree.ts";

type OpenConversation = (conversationId: string, title?: string) => void;
type SessionFlowNode = Node<{ placed: SubagentGraphNode }, "session">;

/** What a box needs from the graph around it. */
interface GraphActions {
	currentId: string;
	/** The reading direction of the page, for the text inside a box. */
	dir: "ltr" | "rtl";
	onFocus: (id: string, element: HTMLElement) => void;
	/** Answers whether the key did anything: moved the focus or unfolded a box. */
	onMove: (id: string, move: SubagentGraphMove) => boolean;
	onOpen: (node: SubagentTreeNode) => void;
	onToggle: (id: string) => void;
	/** The one box that takes Tab. */
	tabStopId: string | undefined;
}

const GraphActionsContext = createContext<GraphActions | null>(null);

const BOX_SELECTOR = "[data-graph-node]";
/** The line ends: needed by the canvas, not shown. */
const HANDLE_CLASS =
	"!pointer-events-none !size-px !min-h-0 !min-w-0 !border-0 !bg-transparent";
const BOX_SIZE = { height: GRAPH_NODE_HEIGHT, width: GRAPH_NODE_WIDTH };

const KEY_MOVES = new Map<string, SubagentGraphMove>([
	["ArrowDown", "down"],
	["ArrowLeft", "left"],
	["ArrowRight", "right"],
	["ArrowUp", "up"],
	["End", "last"],
	["Home", "first"],
]);

const STATE_BORDER_CLASS: Record<SubagentGraphState, string> = {
	done: "border-success/50",
	failed: "border-destructive/60",
	idle: "border-border",
	interrupted: "border-warning/60",
	running: "border-primary/60",
	waiting: "border-warning/60",
};

/** The state of a thread in a word, as the list beside the graph says it. */
function stateLabel(state: SubagentGraphState, tl: LiteralMessage): string {
	switch (state) {
		case "running":
			return tl("Running");
		case "waiting":
			return tl("Waiting");
		case "failed":
			return tl("Failed");
		case "interrupted":
			return tl("Interrupted");
		case "done":
			return tl("Done");
		default:
			return tl("Idle");
	}
}

function SessionBox({ data }: NodeProps<SessionFlowNode>) {
	const tl = useLiteralMessages();
	const actions = useContext(GraphActionsContext);
	if (!actions) {
		return null;
	}
	const { placed } = data;
	const { node } = placed;
	const title = node.title ?? tl("Session");
	const current = node.id === actions.currentId;
	const tabStop = node.id === actions.tabStopId;
	const meta = conversationRunStatusMeta(node.status ?? undefined);

	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (
			event.defaultPrevented ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey
		) {
			return;
		}
		const move = KEY_MOVES.get(event.key);
		// A key with nowhere to go is left to the browser, so it can still scroll.
		if (move && actions.onMove(node.id, move)) {
			event.preventDefault();
			event.stopPropagation();
		}
	};

	return (
		<div
			className="pointer-events-auto relative"
			data-depth={placed.depth}
			data-state={placed.state}
			data-testid="thread-graph-node"
			style={BOX_SIZE}
		>
			<Handle
				className={HANDLE_CLASS}
				isConnectable={false}
				position={Position.Top}
				type="target"
			/>
			<button
				aria-current={current ? "page" : undefined}
				className={cn(
					"flex size-full cursor-pointer flex-col justify-between rounded-xl border bg-card px-3 py-2 text-start transition-colors duration-150 hover:bg-muted hover:duration-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
					STATE_BORDER_CLASS[placed.state],
					current && "bg-muted ring-2 ring-ring/50"
				)}
				data-graph-node={node.id}
				data-kind={node.kind}
				dir={actions.dir}
				onClick={() => actions.onOpen(node)}
				onFocus={(event) => actions.onFocus(node.id, event.currentTarget)}
				onKeyDown={onKeyDown}
				tabIndex={tabStop ? 0 : -1}
				type="button"
			>
				<span className="flex items-start gap-1.5">
					{meta ? (
						<span
							aria-hidden="true"
							className={cn(
								"mt-1.5 size-1.5 shrink-0 rounded-full",
								meta.dotClass
							)}
							data-run-status={node.status}
						/>
					) : null}
					<span
						className="line-clamp-2 min-w-0 break-words font-medium text-sm leading-[1.125rem]"
						data-ryu-i18n="off"
						data-testid="thread-graph-title"
						title={title}
					>
						{title}
					</span>
				</span>
				<span className="flex items-center justify-between gap-2 text-muted-foreground text-xs">
					<span
						className="min-w-0 truncate"
						data-ryu-i18n="off"
						data-testid="thread-graph-agent"
					>
						{node.agentName ?? ""}
					</span>
					<span className="shrink-0" data-testid="thread-graph-state">
						{stateLabel(placed.state, tl)}
					</span>
				</span>
			</button>
			{placed.hasChildren ? (
				<span className="pointer-events-none absolute inset-x-0 -bottom-2.5 flex justify-center">
					<button
						aria-expanded={!placed.collapsed}
						aria-label={
							placed.collapsed
								? tl("Expand {title}", { title })
								: tl("Collapse {title}", { title })
						}
						className="pointer-events-auto inline-flex h-5 min-w-5 cursor-pointer items-center justify-center rounded-full border border-border bg-background px-1 text-muted-foreground text-xs transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						data-testid="thread-graph-toggle"
						onClick={(event) => {
							event.stopPropagation();
							actions.onToggle(node.id);
						}}
						tabIndex={tabStop ? 0 : -1}
						type="button"
					>
						{placed.collapsed ? (
							<span
								className="before:content-['+']"
								data-ryu-i18n="off"
								data-testid="thread-graph-hidden"
							>
								{placed.hiddenCount}
							</span>
						) : (
							<HugeiconsIcon
								className="size-3"
								icon={MinusSignIcon}
								strokeWidth={2}
							/>
						)}
					</button>
				</span>
			) : null}
			<Handle
				className={HANDLE_CLASS}
				isConnectable={false}
				position={Position.Bottom}
				type="source"
			/>
		</div>
	);
}

const NODE_TYPES: NodeTypes = { session: SessionBox };

/** Undo the scroll a browser applies to bring a focused box into a clipped frame. */
function undoFocusScroll(from: HTMLElement, frame: HTMLElement) {
	for (
		let element: HTMLElement | null = from;
		element;
		element = element === frame ? null : element.parentElement
	) {
		if (element.scrollLeft !== 0 || element.scrollTop !== 0) {
			element.scrollLeft = 0;
			element.scrollTop = 0;
		}
	}
}

export function ThreadTreeGraph({
	currentId,
	onOpenConversation,
	roots,
	truncated = false,
}: {
	/** The open thread, whose box is marked. */
	currentId: string;
	onOpenConversation: OpenConversation;
	roots: readonly SubagentTreeNode[];
	/** Core cut the tree at its level or thread limit. */
	truncated?: boolean;
}) {
	const tl = useLiteralMessages();
	const ariaLabels = useReactFlowAriaLabels();
	const dir = useDirection() === "rtl" ? "rtl" : "ltr";
	const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
	const [focusedId, setFocusedId] = useState<string | null>(null);
	const [frame, setFrame] = useState<GraphFrame | null>(null);
	const frameRef = useRef<HTMLElement | null>(null);
	const flowRef = useRef<ReactFlowInstance<SessionFlowNode, Edge> | null>(null);
	const layout = useMemo(
		() => layoutSubagentGraph(roots, collapsed),
		[collapsed, roots]
	);
	// One box takes Tab: the one last focused, else the open thread, else the top.
	const tabStopId =
		[focusedId, currentId].find((id) =>
			layout.nodes.some((node) => node.id === id)
		) ?? layout.nodes[0]?.id;
	// A small map of the nest, only when part of it is out of sight.
	const minimap = frame !== null && showsGraphMinimap(layout, frame);

	// The first view depends on the size of the frame, so the canvas waits for it.
	useLayoutEffect(() => {
		const element = frameRef.current;
		if (element) {
			setFrame({ height: element.clientHeight, width: element.clientWidth });
		}
	}, []);

	const nodes = useMemo<SessionFlowNode[]>(
		() =>
			layout.nodes.map((placed) => ({
				data: { placed },
				draggable: false,
				focusable: false,
				height: GRAPH_NODE_HEIGHT,
				id: placed.id,
				position: { x: placed.x, y: placed.y },
				selectable: false,
				type: "session",
				width: GRAPH_NODE_WIDTH,
			})),
		[layout]
	);
	const edges = useMemo<Edge[]>(() => {
		const running = new Set(
			layout.nodes
				.filter((node) => node.state === "running")
				.map((node) => node.id)
		);
		return layout.edges.map((edge) => ({
			// The line into a working session moves.
			animated: running.has(edge.target),
			focusable: false,
			id: edge.id,
			selectable: false,
			source: edge.source,
			style: { stroke: "var(--muted-foreground)", strokeWidth: 1.25 },
			target: edge.target,
			type: "smoothstep",
		}));
	}, [layout]);

	const toggle = (id: string) =>
		setCollapsed((previous) => {
			const next = new Set(previous);
			if (!next.delete(id)) {
				next.add(id);
			}
			return next;
		});

	const actions: GraphActions = {
		currentId,
		dir,
		onFocus: (id, element) => {
			setFocusedId(id);
			const frameElement = frameRef.current;
			const flow = flowRef.current;
			const placed = layout.nodes.find((node) => node.id === id);
			if (!(frameElement && flow && placed)) {
				return;
			}
			undoFocusScroll(element, frameElement);
			const viewport = flow.getViewport();
			const size = {
				height: frameElement.clientHeight,
				width: frameElement.clientWidth,
			};
			if (!isBoxClear(placed, viewport, size, minimap)) {
				flow.setCenter(
					placed.x + GRAPH_NODE_WIDTH / 2,
					placed.y + GRAPH_NODE_HEIGHT / 2,
					{ duration: 150, zoom: viewport.zoom }
				);
			}
		},
		onMove: (id, move) => {
			const placed = layout.nodes.find((node) => node.id === id);
			if (move === "down" && placed?.collapsed) {
				toggle(id);
				return true;
			}
			const next = subagentGraphNeighbor(layout, id, move);
			if (next === null || next === id) {
				return false;
			}
			const boxes =
				frameRef.current?.querySelectorAll<HTMLElement>(BOX_SELECTOR) ?? [];
			for (const box of boxes) {
				if (box.dataset.graphNode === next) {
					box.focus({ preventScroll: true });
					return true;
				}
			}
			return false;
		},
		onOpen: (node) =>
			onOpenConversation(node.conversationId, node.title ?? undefined),
		onToggle: toggle,
		tabStopId,
	};

	return (
		<div className="flex flex-col gap-1">
			<section
				aria-label={tl("Session graph")}
				className="relative h-[min(28rem,60vh)] w-full overflow-hidden rounded-lg border border-border bg-muted/20"
				data-testid="thread-graph"
				dir="ltr"
				ref={frameRef}
			>
				{frame && layout.nodes.length > 0 ? (
					<GraphActionsContext.Provider value={actions}>
						<ReactFlow
							ariaLabelConfig={ariaLabels}
							className="!bg-transparent"
							defaultViewport={openingGraphViewport(layout, frame, currentId)}
							deleteKeyCode={null}
							edges={edges}
							edgesFocusable={false}
							elementsSelectable={false}
							maxZoom={GRAPH_MAX_ZOOM}
							minZoom={GRAPH_MIN_ZOOM}
							multiSelectionKeyCode={null}
							nodes={nodes}
							nodesConnectable={false}
							nodesDraggable={false}
							nodesFocusable={false}
							nodeTypes={NODE_TYPES}
							onInit={(instance) => {
								flowRef.current = instance;
							}}
							panActivationKeyCode={null}
							proOptions={{ hideAttribution: true }}
							selectionKeyCode={null}
							zoomActivationKeyCode={null}
							zoomOnDoubleClick={false}
						>
							<Background color="var(--border)" gap={22} size={1} />
							<Controls
								className="workflow-controls"
								fitViewOptions={{ padding: graphFitPadding(layout, frame) }}
								position="bottom-left"
								showInteractive={false}
							/>
							{minimap ? (
								<MiniMap
									className="!rounded-lg !bg-muted"
									pannable
									position="bottom-right"
									style={GRAPH_MINIMAP_SIZE}
									zoomable
								/>
							) : null}
						</ReactFlow>
					</GraphActionsContext.Provider>
				) : null}
			</section>
			{truncated ? (
				<p
					className="text-(length:--text-detail) px-2 text-muted-foreground"
					data-testid="thread-graph-truncated"
				>
					{tl(
						"Showing part of this session tree. It is too large to list in full."
					)}
				</p>
			) : null}
		</div>
	);
}
