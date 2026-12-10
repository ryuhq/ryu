import { ConfirmCard } from "./confirm-card.tsx";
import {
	type ConfirmPartLike,
	confirmCardFromPart,
	confirmCardState,
} from "./confirm-card-model.ts";
import { useConfirmCardHost } from "./confirm-host-context.tsx";
import { confirmOutcomeFromAnswerText } from "./confirm-transcript.ts";

/**
 * A Question tool part that carries a confirm card (Core's `confirm_action`):
 * the card in the transcript, in the state the part and the chat around it
 * say it is in.
 */
export function ConfirmTool({
	chatStatus,
	part,
}: {
	chatStatus?: string;
	part: ConfirmPartLike;
}) {
	const host = useConfirmCardHost();
	const card = confirmCardFromPart(part);
	if (!card) {
		return null;
	}
	const toolCallId = typeof part.toolCallId === "string" ? part.toolCallId : "";
	const laterText = host.laterAnswers.get(toolCallId);
	const state = confirmCardState({
		card,
		later:
			laterText === undefined
				? undefined
				: confirmOutcomeFromAnswerText(card, laterText),
		// The turn that posted the card is still streaming, or the card is in
		// the newest assistant message, where a turn can still be waiting.
		live: chatStatus === "streaming" || host.liveIds.has(toolCallId),
		part,
		pressed: host.pressed.get(toolCallId),
	});
	const answer = host.answer;
	const deferred = state.kind === "waiting" && state.deferred;
	return (
		<ConfirmCard
			card={card}
			onPress={
				answer && toolCallId
					? (button, note) =>
							answer({ button, card, deferred, note, toolCallId })
					: undefined
			}
			state={state}
		/>
	);
}
