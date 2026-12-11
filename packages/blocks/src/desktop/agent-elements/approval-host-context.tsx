import { createContext, type ReactNode, useContext } from "react";
import type { ApprovalRequest } from "./approval-record.ts";

/**
 * What the approval card in the transcript needs from the shell.
 * `packages/blocks` draws the card; the host owns the open request and the
 * way an answer reaches Core.
 *
 * `respond` runs only from a user click on the card. It is the host's one
 * answer path, the same one its composer prompt uses, so both places clear
 * together and a request is answered once.
 */
export interface ApprovalHost {
	/** The request the user can answer right now, or `null`. */
	activeRequestId: string | null;
	/**
	 * What this window already answered for `requestId`, an option id or
	 * `null` for a dismissal. `undefined` when it did not answer it.
	 */
	answerFor(requestId: string): string | null | undefined;
	/**
	 * What the request would run, drawn by the host with the same rows its
	 * composer prompt shows (the endpoint and deciding fields of a Ryu API
	 * call, the command, masked header and environment values). A host that
	 * lets the user answer on the card must show there what they approve, so
	 * this is not optional.
	 */
	renderCall(request: ApprovalRequest): ReactNode;
	/** Send the user's choice for `requestId`. */
	respond(requestId: string, optionId: string | null): void;
}

const ApprovalHostContext = createContext<ApprovalHost | null>(null);

export { ApprovalHostContext };

/**
 * Read the injected approval host, or `null` when none is mounted. The card
 * then shows the request and its outcome in its own short form and offers no
 * buttons.
 */
export function useApprovalHost(): ApprovalHost | null {
	return useContext(ApprovalHostContext);
}
