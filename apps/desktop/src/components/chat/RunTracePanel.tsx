// apps/desktop/src/components/chat/RunTracePanel.tsx
//
// Run trace waterfall (M4 / issue #178, hierarchical traces).
//
// Shows one reply's spans as a tree (agent runs, model and tool calls,
// retrieval, memory, workflow steps, guardrails), positioned on that reply's
// own timeline. `TurnRunTrace.tsx` loads the conversation's trace and mounts a
// waterfall under each reply; `run-trace-turns.ts` cuts the run into replies.
// Spans come from Core (`GET /api/runs/:id/trace?format=tree`); tokens and cost
// come from Gateway audit (joined on the model-call span's session id). When
// the Gateway is unreachable the waterfall still renders, without usage.

import {
	AiBrain01Icon,
	AlertCircleIcon,
	ArrowDown01Icon,
	ComputerTerminal01Icon,
	DatabaseIcon,
	RoboticIcon,
	Search01Icon,
	Shield01Icon,
	WorkflowSquare01Icon,
	ZapIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { cn } from "@ryu/ui/lib/utils.ts";
import { useMemo, useState } from "react";
import { formatMicroUsd } from "@/src/lib/api/optimizer.ts";
import {
	flattenTraceTree,
	type TraceNode,
	usageTotals,
} from "@/src/lib/api/runs.ts";
import { formatDuration, formatTokens } from "./RunTracePanel-format.ts";
import type { TurnTraceSlice } from "./run-trace-turns.ts";

interface KindStyle {
	bar: string;
	icon: typeof ZapIcon;
	label: string;
	text: string;
}

const KIND_STYLES: Record<string, KindStyle> = {
	agent_run: {
		bar: "bg-primary/70",
		icon: RoboticIcon,
		label: "Agent run",
		text: "text-primary",
	},
	workflow_run: {
		bar: "bg-primary/70",
		icon: WorkflowSquare01Icon,
		label: "Workflow",
		text: "text-primary",
	},
	workflow_step: {
		bar: "bg-primary/40",
		icon: WorkflowSquare01Icon,
		label: "Step",
		text: "text-primary",
	},
	model_call: {
		bar: "bg-info",
		icon: ZapIcon,
		label: "Model",
		text: "text-status-info",
	},
	tool_call: {
		bar: "bg-warning",
		icon: ComputerTerminal01Icon,
		label: "Tool",
		text: "text-status-warning",
	},
	retrieval: {
		bar: "bg-success",
		icon: Search01Icon,
		label: "Retrieval",
		text: "text-status-success",
	},
	memory: {
		bar: "bg-success",
		icon: AiBrain01Icon,
		label: "Memory",
		text: "text-status-success",
	},
	guardrail: {
		bar: "bg-muted-foreground/50",
		icon: Shield01Icon,
		label: "Guardrail",
		text: "text-muted-foreground",
	},
};

const FALLBACK_STYLE: KindStyle = {
	bar: "bg-muted-foreground/50",
	icon: DatabaseIcon,
	label: "Span",
	text: "text-muted-foreground",
};

function kindStyle(node: TraceNode): KindStyle {
	const kind = node.normalizedKind ?? node.span.kind.replace("-", "_");
	return KIND_STYLES[kind] ?? FALLBACK_STYLE;
}

export { formatDuration } from "./RunTracePanel-format.ts";

/**
 * Bar geometry as percentages of the timeline's total duration. `originMs` is
 * where that timeline starts on the run's clock: a reply's first span, so its
 * bars fill its own track instead of a sliver of the whole conversation's.
 */
export function barGeometry(
	node: TraceNode,
	totalMs: number,
	originMs = 0
): { left: number; width: number } {
	const total = Math.max(totalMs, 1);
	const offset = Math.max(0, node.offsetMs - originMs);
	const left = Math.min(100, Math.max(0, (offset / total) * 100));
	const duration = node.durationMs ?? total - offset;
	const width = Math.max(0.5, Math.min(100 - left, (duration / total) * 100));
	return { left, width };
}

function payloadText(value: unknown): string {
	return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function SpanDetail({ node }: { node: TraceNode }) {
	const tl = useLiteralMessages();
	const { span, usage } = node;
	const attributes = Object.entries(span.attributes);
	return (
		<div
			className="my-1 space-y-1 rounded-lg bg-muted px-3 py-2 text-xs"
			data-testid="trace-span-detail"
		>
			<dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1">
				<dt className="text-muted-foreground">Status</dt>
				<dd
					className={cn(span.status === "error" && "text-status-destructive")}
				>
					{span.status}
				</dd>
				{span.agentId ? (
					<>
						<dt className="text-muted-foreground">Agent</dt>
						<dd className="tabular-nums">{span.agentId}</dd>
					</>
				) : null}
				{span.argsHash ? (
					<>
						<dt className="text-muted-foreground">Input fingerprint</dt>
						<dd className="tabular-nums">{span.argsHash.slice(0, 16)}…</dd>
					</>
				) : null}
				{usage ? (
					<>
						<dt className="text-muted-foreground">Tokens</dt>
						<dd>
							{tl("{inputTokens} in · {outputTokens} out", {
								inputTokens: String(usage.inputTokens ?? 0),
								outputTokens: String(usage.outputTokens ?? 0),
							})}
						</dd>
						<dt className="text-muted-foreground">Cost</dt>
						<dd>{formatMicroUsd(usage.costMicroUsd)}</dd>
						<dt className="text-muted-foreground">Provider latency</dt>
						<dd>{formatDuration(usage.latencyMs)}</dd>
					</>
				) : null}
				{attributes.map(([key, value]) => (
					<div className="contents" key={key}>
						<dt className="text-muted-foreground">{key}</dt>
						<dd className="break-all tabular-nums">
							{typeof value === "string" ? value : JSON.stringify(value)}
						</dd>
					</div>
				))}
			</dl>
			{span.error ? (
				<p className="text-status-destructive">{span.error}</p>
			) : null}
			{span.input === undefined ? null : (
				<pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-background p-2 font-sans">
					{payloadText(span.input)}
				</pre>
			)}
			{span.output === undefined ? null : (
				<pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-background p-2 font-sans">
					{payloadText(span.output)}
				</pre>
			)}
		</div>
	);
}

interface WaterfallRowProps {
	/** The depth drawn at the edge; rows indent from there. */
	baseDepth: number;
	collapsed: boolean;
	hasChildren: boolean;
	node: TraceNode;
	onSelect: () => void;
	onToggle: () => void;
	originMs: number;
	/** Leave room for the collapse arrow, so nested and flat rows line up. */
	reserveToggle: boolean;
	selected: boolean;
	totalMs: number;
}

function WaterfallRow({
	baseDepth,
	collapsed,
	hasChildren,
	node,
	onSelect,
	onToggle,
	originMs,
	reserveToggle,
	selected,
	totalMs,
}: WaterfallRowProps) {
	const style = kindStyle(node);
	const failed = node.span.status === "error";
	const { left, width } = barGeometry(node, totalMs, originMs);
	const totals = node.children.length > 0 ? usageTotals(node) : null;
	const tokens = node.usage
		? (node.usage.inputTokens ?? 0) + (node.usage.outputTokens ?? 0)
		: (totals?.inputTokens ?? 0) + (totals?.outputTokens ?? 0);
	return (
		<div
			className={cn(
				"grid h-8 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-2 rounded-lg",
				selected && "bg-muted"
			)}
			data-testid="trace-waterfall-row"
		>
			<div
				className="flex min-w-0 items-center gap-1"
				style={{
					paddingInlineStart: `${Math.max(0, node.depth - baseDepth) * 12}px`,
				}}
			>
				{hasChildren ? (
					<Button
						aria-expanded={!collapsed}
						aria-label={collapsed ? "Expand span" : "Collapse span"}
						className="shrink-0"
						onClick={onToggle}
						size="icon-sm"
						variant="ghost-muted"
					>
						<HugeiconsIcon
							className={cn(
								"size-3.5 transition-transform duration-(--duration-base) ease-move",
								collapsed && "-rotate-90 rtl:rotate-90"
							)}
							icon={ArrowDown01Icon}
						/>
					</Button>
				) : (
					<span className={cn("shrink-0", reserveToggle ? "w-8" : "w-1.5")} />
				)}
				<button
					aria-pressed={selected}
					className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
					onClick={onSelect}
					type="button"
				>
					<HugeiconsIcon
						className={cn(
							"size-3.5 shrink-0",
							failed ? "text-status-destructive" : "text-muted-foreground"
						)}
						icon={failed ? AlertCircleIcon : style.icon}
					/>
					<span className="truncate text-foreground text-xs">
						{node.span.name}
					</span>
					<span className="shrink-0 text-muted-foreground text-xs">
						{style.label}
					</span>
				</button>
			</div>
			<div className="flex min-w-0 items-center gap-2">
				<div className="relative h-1.5 min-w-0 flex-1 rounded-full bg-muted">
					<div
						className={cn(
							"absolute top-0 h-1.5 rounded-full",
							failed ? "bg-destructive/70" : style.bar
						)}
						style={{ left: `${left}%`, width: `${width}%` }}
					/>
				</div>
				<span className="w-14 shrink-0 text-end text-muted-foreground text-xs tabular-nums">
					{formatDuration(node.durationMs)}
				</span>
				<span className="w-12 shrink-0 text-end text-muted-foreground text-xs tabular-nums">
					{tokens > 0 ? formatTokens(tokens) : ""}
				</span>
			</div>
		</div>
	);
}

// ── One reply's waterfall ─────────────────────────────────────────────────────

/** The steps of one reply: usage totals, then a row per span. */
export function TraceWaterfall({ slice }: { slice: TurnTraceSlice }) {
	const tl = useLiteralMessages();
	const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const rows = useMemo(
		() => flattenTraceTree(slice.steps, collapsed),
		[slice.steps, collapsed]
	);
	const nested = rows.some((row) => row.hasChildren);
	const totalMs = Math.max(slice.durationMs, 1);

	const toggle = (id: string) =>
		setCollapsed((current) => {
			const next = new Set(current);
			if (next.has(id)) {
				next.delete(id);
			} else {
				next.add(id);
			}
			return next;
		});

	return (
		<div data-testid="run-trace-waterfall">
			{slice.modelCalls > 0 ? (
				<div className="mb-1 flex flex-wrap gap-x-4 gap-y-1 px-1.5 text-muted-foreground text-xs tabular-nums">
					<span>
						{tl("{tokenCount} tokens", {
							tokenCount: formatTokens(slice.tokens),
						})}
					</span>
					<span>{formatMicroUsd(slice.costMicroUsd)}</span>
				</div>
			) : null}
			<div className="flex flex-col">
				{rows.map(({ node, hasChildren }) => (
					<div key={node.span.id}>
						<WaterfallRow
							baseDepth={slice.baseDepth}
							collapsed={collapsed.has(node.span.id)}
							hasChildren={hasChildren}
							node={node}
							onSelect={() =>
								setSelectedId((current) =>
									current === node.span.id ? null : node.span.id
								)
							}
							onToggle={() => toggle(node.span.id)}
							originMs={slice.originOffsetMs}
							reserveToggle={nested}
							selected={selectedId === node.span.id}
							totalMs={totalMs}
						/>
						{selectedId === node.span.id ? <SpanDetail node={node} /> : null}
					</div>
				))}
			</div>
		</div>
	);
}
