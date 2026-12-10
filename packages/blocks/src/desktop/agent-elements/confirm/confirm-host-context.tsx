import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useMemo,
	useState,
} from "react";
import type { AgentChatProps } from "../types.ts";
import {
	type ConfirmButton,
	type ConfirmCardData,
	type ConfirmOutcome,
	confirmAnswerFor,
	confirmOutcomeFromAnswer,
	confirmQuestionFor,
} from "./confirm-card-model.ts";
import { scanConfirmTranscript } from "./confirm-transcript.ts";

/** One pressed button on its way to the agent. */
export interface ConfirmAnswerRequest {
	button: ConfirmButton;
	card: ConfirmCardData;
	/** The card no longer blocks its turn, so the answer travels as a message. */
	deferred: boolean;
	note: string;
	toolCallId: string;
}

/** What a confirm card needs from the chat it sits in. */
export interface ConfirmCardHost {
	/** Deliver a pressed button. Null in a chat that cannot answer. */
	answer: ((request: ConfirmAnswerRequest) => void) | null;
	/** Deferred cards answered by a later user message: card id to its text. */
	laterAnswers: ReadonlyMap<string, string>;
	/** Cards in the newest assistant message, which a turn can still wait on. */
	liveIds: ReadonlySet<string>;
	/** Buttons pressed in this session, shown before Core's record arrives. */
	pressed: ReadonlyMap<string, ConfirmOutcome>;
}

const NO_HOST: ConfirmCardHost = {
	answer: null,
	laterAnswers: new Map(),
	liveIds: new Set(),
	pressed: new Map(),
};

const ConfirmCardHostContext = createContext<ConfirmCardHost>(NO_HOST);

/** The chat's confirm card host, or a read-only one outside a chat. */
export function useConfirmCardHost(): ConfirmCardHost {
	return useContext(ConfirmCardHostContext);
}

/**
 * Wires the confirm cards of one transcript to the chat's Question answer
 * path. A press goes out through `questionTool.onAnswers`, the same callback
 * the composer question bar uses, so the host answers the waiting tool call or
 * sends the answer as a message when the turn stopped waiting.
 */
export function ConfirmCardHostProvider({
	children,
	messages,
	questionTool,
}: {
	children: ReactNode;
	messages: AgentChatProps["messages"];
	questionTool: AgentChatProps["questionTool"];
}) {
	const [pressed, setPressed] = useState<ReadonlyMap<string, ConfirmOutcome>>(
		() => new Map()
	);
	const scan = useMemo(() => scanConfirmTranscript(messages), [messages]);
	const onAnswer = questionTool?.onAnswer;
	const onAnswers = questionTool?.onAnswers;
	const answer = useCallback(
		(request: ConfirmAnswerRequest) => {
			if (!onAnswers) {
				return;
			}
			const reply = confirmAnswerFor(request.button, request.note);
			const question = confirmQuestionFor(request.card);
			const outcome = confirmOutcomeFromAnswer(
				request.card,
				reply,
				new Date().toISOString()
			);
			setPressed((previous) =>
				new Map(previous).set(request.toolCallId, outcome)
			);
			onAnswer?.({
				answer: reply,
				question,
				toolCallId: request.toolCallId,
			});
			onAnswers({
				answers: [reply],
				async: request.deferred,
				questions: [question],
				toolCallId: request.toolCallId,
			});
		},
		[onAnswer, onAnswers]
	);
	const value = useMemo<ConfirmCardHost>(
		() => ({
			answer: onAnswers ? answer : null,
			laterAnswers: scan.laterAnswers,
			liveIds: scan.liveIds,
			pressed,
		}),
		[answer, onAnswers, pressed, scan]
	);
	return (
		<ConfirmCardHostContext.Provider value={value}>
			{children}
		</ConfirmCardHostContext.Provider>
	);
}
