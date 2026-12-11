// apps/desktop/src/components/chat/run-trace-turns.ts
//
// Core records a conversation's spans as one run, with no link to the message
// each span served. A reply's own steps are the spans that started between its
// turn's first message and the next turn's, so this module cuts the run into
// turns by time. Pure: no fetching and no UI.

import {
	type RunTraceTree,
	type TraceNode,
	usageTotals,
} from "@/src/lib/api/runs.ts";

/**
 * How far a span may start before its turn's message. The message is stamped
 * where it was sent and the span where it ran, so the two clocks can disagree
 * by a little; a span that starts just before "its" message still belongs to it.
 */
export const TURN_MATCH_SLACK_MS = 1500;

/** The part of a turn's place on the timeline the cut reads. */
export interface TurnTraceBounds {
	/** The oldest turn of the conversation: it also takes any earlier span. */
	isFirstTurn: boolean;
	/** When the next dated turn began; `null` for the newest dated turn. */
	nextStartedAtMs: number | null;
	/** When the turn began; `null` when its messages carry no time. */
	startedAtMs: number | null;
}

/** One turn's share of a run trace. */
export interface TurnTraceSlice {
	/** The depth of the shallowest step, so its row starts at the edge. */
	baseDepth: number;
	costMicroUsd: number;
	/** First span start to last span end. */
	durationMs: number;
	/** Failed steps, nested ones included. */
	errorCount: number;
	modelCalls: number;
	/** The run-relative offset of the turn's first span, for bar positions. */
	originOffsetMs: number;
	/** A span is still open. */
	running: boolean;
	/** Every step of the turn, nested ones included. */
	stepCount: number;
	/**
	 * What the reply did, in order. Core wraps each turn in one `agent_run`
	 * span; that wrapper is the reply itself, not a step of it, so its children
	 * stand in for it here.
	 */
	steps: TraceNode[];
	tokens: number;
}

/** Spans that only wrap a whole run. */
const RUN_WRAPPER_KINDS = new Set(["agent_run", "workflow_run"]);

/**
 * A run wrapper's children in its place. A wrapper stays when it is all there
 * is to show: it has no children, or it failed (its error is the reply's).
 */
function unwrapRuns(roots: readonly TraceNode[]): TraceNode[] {
	return roots.flatMap((root) => {
		const kind = root.normalizedKind ?? root.span.kind.replace("-", "_");
		const wrapsSteps =
			RUN_WRAPPER_KINDS.has(kind) &&
			root.children.length > 0 &&
			root.span.status !== "error";
		return wrapsSteps ? root.children : [root];
	});
}

/**
 * The spans of one turn, or `null` when it has none. An undated turn gets
 * nothing (its spans stay with the dated turn before it), except the first
 * turn, which takes everything up to the next dated turn.
 */
export function sliceTurnTrace(
	tree: RunTraceTree,
	bounds: TurnTraceBounds
): TurnTraceSlice | null {
	let lower: number | null = null;
	if (bounds.isFirstTurn) {
		lower = Number.NEGATIVE_INFINITY;
	} else if (bounds.startedAtMs !== null) {
		lower = bounds.startedAtMs - TURN_MATCH_SLACK_MS;
	}
	if (lower === null) {
		return null;
	}
	const from = lower;
	const until =
		bounds.nextStartedAtMs === null
			? Number.POSITIVE_INFINITY
			: bounds.nextStartedAtMs - TURN_MATCH_SLACK_MS;
	const roots = tree.roots.filter(
		(root) => root.span.startedAt >= from && root.span.startedAt < until
	);
	if (roots.length === 0) {
		return null;
	}

	const steps = unwrapRuns(roots);
	const slice: TurnTraceSlice = {
		baseDepth: Math.min(...steps.map((step) => step.depth)),
		costMicroUsd: 0,
		durationMs: 0,
		errorCount: 0,
		modelCalls: 0,
		originOffsetMs: Number.POSITIVE_INFINITY,
		running: false,
		stepCount: 0,
		steps,
		tokens: 0,
	};
	// Time and state come from every span, wrappers included: the wrapper is
	// what spans the whole turn, waits between steps and all.
	let startedAt = Number.POSITIVE_INFINITY;
	let endedAt = Number.NEGATIVE_INFINITY;
	const spans = [...roots];
	while (spans.length > 0) {
		const node = spans.pop();
		if (!node) {
			break;
		}
		if (node.span.status === "running") {
			slice.running = true;
		}
		startedAt = Math.min(startedAt, node.span.startedAt);
		endedAt = Math.max(endedAt, node.span.endedAt ?? node.span.startedAt);
		slice.originOffsetMs = Math.min(slice.originOffsetMs, node.offsetMs);
		spans.push(...node.children);
	}
	slice.durationMs = Math.max(0, endedAt - startedAt);
	const shown = [...steps];
	while (shown.length > 0) {
		const node = shown.pop();
		if (!node) {
			break;
		}
		slice.stepCount += 1;
		if (node.span.status === "error") {
			slice.errorCount += 1;
		}
		shown.push(...node.children);
	}
	for (const root of roots) {
		const usage = usageTotals(root);
		slice.costMicroUsd += usage.costMicroUsd;
		slice.modelCalls += usage.modelCalls;
		slice.tokens += usage.inputTokens + usage.outputTokens;
	}
	return slice;
}
