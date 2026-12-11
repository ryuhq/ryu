import { createContext, type ReactNode, useContext } from "react";

/** One turn's place on the conversation's timeline. */
export interface TurnTraceWindow {
	/** The oldest turn of the whole conversation, not just of the loaded page. */
	isFirstTurn: boolean;
	isLastTurn: boolean;
	/** When the next dated turn began; `null` for the newest dated turn. */
	nextStartedAtMs: number | null;
	/** When this turn began; `null` when its messages carry no time. */
	startedAtMs: number | null;
	turnKey: string;
}

/**
 * Draws what a turn's run did (its model and tool calls) under the reply.
 * `packages/blocks` owns where the row sits; the host owns the trace data,
 * which is recorded per conversation and split into turns by time.
 */
export type TurnTraceRenderer = (turn: TurnTraceWindow) => ReactNode;

const TurnTraceHostContext = createContext<TurnTraceRenderer | null>(null);

export { TurnTraceHostContext };

/**
 * The trace row of one settled turn. A component, not a call in the turn's
 * render: it reads the host through context, so a host that mounts or changes
 * its renderer reaches every turn without rebuilding the memoised rows.
 */
export function TurnTraceSlot(turn: TurnTraceWindow) {
	const render = useContext(TurnTraceHostContext);
	return render ? render(turn) : null;
}
