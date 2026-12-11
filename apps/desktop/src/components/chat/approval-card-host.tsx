import {
	type ApprovalHost,
	ApprovalHostContext,
} from "@ryu/blocks/desktop/agent-elements/approval-host-context.tsx";
import type { ApprovalRequest } from "@ryu/blocks/desktop/agent-elements/approval-record.ts";
import { type ReactNode, useMemo, useSyncExternalStore } from "react";
import { answeredPermissionKey } from "@/src/store/useInterfaceDetailStore.ts";
import { PermissionCallDetail } from "./permission-call-rows.tsx";

// The host of the approval card in the transcript. The card and the composer
// prompt are two views of one state: ChatPage's open permission request and
// its `respondToPermission`. Whichever place the user answers in, the other
// clears with it, and Core is asked once.

/** How many answers this window remembers. */
const MAX_ANSWERS = 200;

type Answers = ReadonlyMap<string, string | null>;

let answers: Answers = new Map();
const listeners = new Set<() => void>();

/**
 * Remember what this window answered for one request, by its
 * `answeredPermissionKey`. ChatPage calls this from `respondToPermission`, the
 * one path every answer takes (the composer prompt, the workspace interfaces
 * and the card), so the card can show the answer before Core's record of it
 * arrives, and still shows it on a Core that keeps no record.
 */
export function recordApprovalAnswer(key: string, optionId: string | null) {
	const next = new Map(answers);
	next.delete(key);
	next.set(key, optionId);
	if (next.size > MAX_ANSWERS) {
		const oldest = next.keys().next();
		if (!oldest.done) {
			next.delete(oldest.value);
		}
	}
	answers = next;
	for (const listener of listeners) {
		listener();
	}
}

/**
 * What this window answered for `key`, which is an option id, `null` for a dismissal,
 * or `undefined` when it did not answer.
 */
export function approvalAnswer(key: string): string | null | undefined {
	return answers.has(key) ? (answers.get(key) ?? null) : undefined;
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function currentAnswers(): Answers {
	return answers;
}

/** The bindings of ChatPage the host reads. */
export interface ChatApprovalScope {
	/** The newest unanswered permission request of this thread. */
	activePermission: { requestId: string } | null;
	chatTarget: { url: string };
	convId: string | null;
	draftConvId: { current: string };
	effectiveStatus: string;
	respondToPermission: (requestId: string, optionId: string | null) => void;
}

/**
 * The request the user can answer now. Core's waiter goes with the turn, so a
 * request is open only while the turn that asked runs: the same rule the
 * composer prompt follows.
 */
export function openApprovalRequestId(
	scope: Pick<ChatApprovalScope, "activePermission" | "effectiveStatus">
): string | null {
	const busy =
		scope.effectiveStatus === "streaming" ||
		scope.effectiveStatus === "submitted";
	return busy ? (scope.activePermission?.requestId ?? null) : null;
}

/**
 * What a request would run, in the rows of the composer prompt
 * (permission-call-summary.ts): the card never shows less than the prompt.
 */
export function renderApprovalCall(request: ApprovalRequest): ReactNode {
	return (
		<PermissionCallDetail
			options={request.options}
			toolCall={request.toolCall}
		/>
	);
}

export interface ChatApprovalHostProps {
	children: ReactNode;
	scope: ChatApprovalScope;
}

/** Gives the transcript's approval cards this chat's open request and answers. */
export function ChatApprovalHost({ children, scope }: ChatApprovalHostProps) {
	const known = useSyncExternalStore(subscribe, currentAnswers, currentAnswers);
	const activeRequestId = openApprovalRequestId(scope);
	const nodeUrl = scope.chatTarget.url;
	const threadId = scope.convId ?? scope.draftConvId.current;
	const respond = scope.respondToPermission;
	const host = useMemo<ApprovalHost>(
		() => ({
			activeRequestId,
			answerFor: (requestId) => {
				const key = answeredPermissionKey({ nodeUrl, requestId, threadId });
				return known.has(key) ? (known.get(key) ?? null) : undefined;
			},
			renderCall: renderApprovalCall,
			respond,
		}),
		[activeRequestId, known, nodeUrl, respond, threadId]
	);
	return (
		<ApprovalHostContext.Provider value={host}>
			{children}
		</ApprovalHostContext.Provider>
	);
}
