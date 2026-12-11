import { memo, useCallback, useMemo } from "react";
import { useApprovalHost } from "./approval-host-context.tsx";
import {
	type ApprovalRecord,
	type ApprovalRequest,
	approvalCardAt,
	approvalCardState,
} from "./approval-record.ts";
import type { AssistantToolPartContext } from "./assistant-tool-parts.tsx";
import { ApprovalRecordCard } from "./tools/approval-record-card.tsx";

export interface ApprovalRecordPartProps {
	/** Core's record of the request, once the message holds one. */
	record: ApprovalRecord | null;
	request: ApprovalRequest;
	/** The turn that asked is still running. */
	streaming: boolean;
}

/**
 * One approval request of a message, joined with what the host knows: whether
 * the user can answer it now, what this window already answered, and the
 * host's own rendering of the call. Without a host the card shows the request
 * and its outcome and has no buttons.
 */
export const ApprovalRecordPart = memo(function ApprovalRecordPart({
	record,
	request,
	streaming,
}: ApprovalRecordPartProps) {
	const host = useApprovalHost();
	const { requestId } = request;
	const state = approvalCardState(request, record, {
		active: host?.activeRequestId === requestId,
		answer: host?.answerFor(requestId),
		streaming,
	});
	const respond = host?.respond;
	const renderCall = host?.renderCall;
	const callDetail = useMemo(
		() => renderCall?.(request),
		[renderCall, request]
	);
	const onRespond = useCallback(
		(optionId: string | null) => respond?.(requestId, optionId),
		[respond, requestId]
	);
	return (
		<ApprovalRecordCard
			callDetail={callDetail}
			onRespond={respond && state === "pending" ? onRespond : undefined}
			request={request}
			state={state}
		/>
	);
});

/**
 * Draw the approval card of the part at `i`, when that part is a permission
 * prompt or Core's record of one. Any other part draws nothing here.
 */
export function pushApprovalRecordPart(
	{
		isLast,
		isStreaming,
		msg,
		parts,
		pushPart,
	}: Pick<
		AssistantToolPartContext,
		"isLast" | "isStreaming" | "msg" | "parts" | "pushPart"
	>,
	i: number
): void {
	const card = approvalCardAt(parts, i);
	if (!card) {
		return;
	}
	pushPart(
		<ApprovalRecordPart
			key={`${msg.id}-approval-${card.request.requestId}`}
			record={card.record}
			request={card.request}
			streaming={Boolean(isLast && isStreaming)}
		/>
	);
}
