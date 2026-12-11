// apps/desktop/src/components/chat/TurnRunTrace.tsx
//
// The run trace under each reply: one quiet "Worked for 12s · 6 steps" row per
// turn that opens into that turn's waterfall.
//
// `RunTraceProvider` wraps the transcript. It loads the conversation's trace
// once (spans from Core, usage from Gateway audit) and hands the transcript a
// renderer through `TurnTraceHostContext`; each settled turn then draws its own
// share of the run. A turn with no spans draws nothing.

import {
	AlertCircleIcon,
	ArrowDown01Icon,
	Clock01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	TurnTraceHostContext,
	type TurnTraceRenderer,
	type TurnTraceWindow,
} from "@ryu/blocks/desktop/agent-elements/turn-trace-host-context.tsx";
import { useLiteralMessages } from "@ryu/i18n/react";
import { AgentDisclosure } from "@ryu/ui/components/agents/agent-disclosure.tsx";
import { SPRING_SWAP } from "@ryu/ui/lib/ease.ts";
import { cn } from "@ryu/ui/lib/utils.ts";
import { motion, useReducedMotion } from "motion/react";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import { fetchGatewayAudit } from "@/src/lib/api/gateway.ts";
import {
	fetchRunTraceTree,
	joinTraceUsage,
	type RunTraceTree,
} from "@/src/lib/api/runs.ts";
import { TraceWaterfall } from "./RunTracePanel.tsx";
import { formatWorkedDuration } from "./RunTracePanel-format.ts";
import { sliceTurnTrace } from "./run-trace-turns.ts";

/** How long to wait before re-reading a reply whose last span is still open. */
const SETTLE_RETRY_MS = 2000;

interface RunTraceState {
	/**
	 * Ask for a fresh read, once per `key`. A turn uses its own key, so a reply
	 * that has no spans yet is re-read once and never polled.
	 */
	refresh: (key: string, delayMs?: number) => void;
	/** `null` until the first read lands, and again after a failed one. */
	tree: RunTraceTree | null;
}

const RunTraceContext = createContext<RunTraceState | null>(null);

interface RunTraceProviderProps {
	children: ReactNode;
	/** Off for surfaces that hide run detail; the transcript then draws no rows. */
	enabled: boolean;
	/** The conversation id; `null` before the conversation exists. */
	runId: string | null;
	target: ApiTarget;
}

async function loadTrace(
	target: ApiTarget,
	runId: string,
	signal: AbortSignal
): Promise<RunTraceTree> {
	const [spans, audit] = await Promise.all([
		fetchRunTraceTree(target, runId, signal),
		// Usage is optional: a stopped Gateway still leaves the waterfall.
		fetchGatewayAudit(target, { sessionId: runId, limit: 500 }).catch(
			() => null
		),
	]);
	return audit?.reachable ? joinTraceUsage(spans, audit.entries) : spans;
}

/** Loads one conversation's run trace for the replies under it. */
export function RunTraceProvider({
	children,
	enabled,
	runId,
	target,
}: RunTraceProviderProps) {
	const active = enabled && runId !== null;
	const [tree, setTree] = useState<RunTraceTree | null>(null);
	const refreshedKeys = useRef(new Set<string>());
	const loadRef = useRef<() => void>(() => undefined);
	const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

	useEffect(() => {
		setTree(null);
		refreshedKeys.current = new Set();
		if (!(active && runId)) {
			loadRef.current = () => undefined;
			return;
		}
		let controller: AbortController | null = null;
		let disposed = false;
		const load = () => {
			controller?.abort();
			const current = new AbortController();
			controller = current;
			loadTrace(target, runId, current.signal)
				.then((next) => {
					if (!(disposed || current.signal.aborted)) {
						setTree(next);
					}
				})
				// A failed read leaves the last good trace (or no rows) in place:
				// the reply itself is intact, so there is nothing to report on it.
				.catch(() => undefined);
		};
		loadRef.current = load;
		load();
		const pending = timers.current;
		return () => {
			disposed = true;
			controller?.abort();
			for (const timer of pending) {
				clearTimeout(timer);
			}
			pending.clear();
		};
	}, [active, runId, target]);

	const refresh = useCallback((key: string, delayMs = 0) => {
		if (refreshedKeys.current.has(key)) {
			return;
		}
		refreshedKeys.current.add(key);
		if (delayMs <= 0) {
			loadRef.current();
			return;
		}
		const timer = setTimeout(() => {
			timers.current.delete(timer);
			loadRef.current();
		}, delayMs);
		timers.current.add(timer);
	}, []);

	const state = useMemo(() => ({ refresh, tree }), [refresh, tree]);
	return (
		<RunTraceContext.Provider value={state}>
			<TurnTraceHostContext.Provider value={active ? renderTurnRunTrace : null}>
				{children}
			</TurnTraceHostContext.Provider>
		</RunTraceContext.Provider>
	);
}

const renderTurnRunTrace: TurnTraceRenderer = (turn) => (
	<TurnRunTrace {...turn} />
);

/** One reply's row: what its run did, collapsed to a single line. */
function TurnRunTrace({
	isFirstTurn,
	isLastTurn,
	nextStartedAtMs,
	startedAtMs,
	turnKey,
}: TurnTraceWindow) {
	const tl = useLiteralMessages();
	const reduce = useReducedMotion() ?? false;
	const state = useContext(RunTraceContext);
	const tree = state?.tree ?? null;
	const refresh = state?.refresh;
	const [open, setOpen] = useState(false);
	// The waterfall mounts on first open and then stays, so closing and
	// reopening keeps which spans were collapsed or selected.
	const [mounted, setMounted] = useState(false);
	const baseId = useId();
	const slice = useMemo(
		() =>
			tree
				? sliceTurnTrace(tree, { isFirstTurn, nextStartedAtMs, startedAtMs })
				: null,
		[tree, isFirstTurn, nextStartedAtMs, startedAtMs]
	);
	const running = slice?.running ?? false;
	const empty = slice === null;

	// The newest reply is the only one whose spans can still be arriving: it
	// settled a moment ago, after the trace was last read. Re-read once for it,
	// and once more if its last span had not closed yet.
	useEffect(() => {
		if (!(isLastTurn && tree && refresh)) {
			return;
		}
		if (empty) {
			refresh(`${turnKey}:spans`);
		} else if (running) {
			refresh(`${turnKey}:settled`, SETTLE_RETRY_MS);
		}
	}, [empty, isLastTurn, refresh, running, tree, turnKey]);

	if (!slice) {
		return null;
	}
	const failed = slice.errorCount > 0;
	const triggerId = `${baseId}-trigger`;
	const contentId = `${baseId}-content`;
	return (
		<div className="w-full text-sm" data-testid="turn-run-trace">
			<button
				aria-controls={contentId}
				aria-expanded={open}
				className="group flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-md text-start font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
				id={triggerId}
				onClick={() => {
					setMounted(true);
					setOpen((value) => !value);
				}}
				type="button"
			>
				<HugeiconsIcon
					className={cn("size-4 shrink-0", failed && "text-status-destructive")}
					icon={failed ? AlertCircleIcon : Clock01Icon}
				/>
				<span className="truncate tabular-nums">
					{tl(
						"Worked for {duration} · {stepCount, plural, one {{stepLabel} step} other {{stepLabel} steps}}",
						{
							duration: formatWorkedDuration(slice.durationMs),
							stepCount: slice.stepCount,
							stepLabel: String(slice.stepCount),
						}
					)}
					{failed ? (
						<>
							{" · "}
							<span className="text-status-destructive">
								{tl("{errorCount} failed", {
									errorCount: String(slice.errorCount),
								})}
							</span>
						</>
					) : null}
				</span>
				<motion.span
					animate={{ rotate: open ? 180 : 0 }}
					aria-hidden="true"
					className="inline-flex shrink-0 text-muted-foreground/70 group-hover:text-foreground"
					initial={false}
					transition={reduce ? { duration: 0 } : SPRING_SWAP}
				>
					<HugeiconsIcon className="size-3.5" icon={ArrowDown01Icon} />
				</motion.span>
			</button>
			<AgentDisclosure
				aria-labelledby={triggerId}
				id={contentId}
				open={open}
				role="region"
			>
				{mounted ? (
					<div className="scroll-fade max-h-80 overflow-y-auto py-2 pe-1">
						<TraceWaterfall slice={slice} />
					</div>
				) : null}
			</AgentDisclosure>
		</div>
	);
}
