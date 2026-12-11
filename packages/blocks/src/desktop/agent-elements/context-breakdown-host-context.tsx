import { createContext, useContext } from "react";
import type { ContextBreakdownData } from "./context-breakdown-model.ts";

/**
 * What the composer's context card needs from the shell to say WHAT fills the
 * window (chat, files, tools…), not only how full it is. `packages/blocks`
 * draws the card; the host owns the conversation and the call to Core.
 */
export interface ContextBreakdownHost {
	/** The open chat's attribution; `null` until it has loaded, or when Core has none. */
	breakdown: ContextBreakdownData | null;
	/**
	 * Ask the host to load the breakdown and keep it fresh. The card calls this
	 * when it opens, so a chat whose meter is never pointed at costs no request.
	 */
	request: () => void;
}

const ContextBreakdownHostContext = createContext<ContextBreakdownHost | null>(
	null
);

export { ContextBreakdownHostContext };

/** Read the injected host, or `null` when none is mounted (the island, the
 *  extension). The card then draws the turn's own usage instead. */
export function useContextBreakdownHost(): ContextBreakdownHost | null {
	return useContext(ContextBreakdownHostContext);
}
