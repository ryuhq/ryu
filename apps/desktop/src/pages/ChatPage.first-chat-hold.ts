import { useCallback, useEffect, useRef, useState } from "react";
import type { AttachedImage } from "@/components/agent-elements/input-bar.tsx";
import { useFirstChatReadiness } from "@/src/lib/use-first-chat-readiness.ts";
import { useAppStore } from "@/src/store/useAppStore.ts";
import type { useChatPageChrome } from "./ChatPage.chrome.ts";
import type { useChatConversationState } from "./ChatPage.conversation-state.ts";

export type UseChatFirstChatHoldInput = ReturnType<typeof useChatPageChrome> &
	ReturnType<typeof useChatConversationState>;

interface OutgoingMessage {
	attachments?: AttachedImage[];
	content: string;
	role: "user";
}

interface HeldMessage extends OutgoingMessage {
	id: string;
}

/**
 * Hold a message sent while the default agent's first chat is not ready (the
 * local model still downloading, the runtime still setting up), and send it
 * once it is. Without this the first message went to an agent with no model
 * and hung or failed with a raw error. Held messages are joined into one turn
 * so a second send never races the first stream. A signed-in user has a cloud
 * model, a team chat or a cloud run does not use the local stack, so neither
 * is held.
 */
export function useChatFirstChatHold({
	agentId,
	teamId,
	cloudSelectionRef,
	handleSendRef,
}: UseChatFirstChatHoldInput) {
	const signedIn = useAppStore((s) => Boolean(s.oidcUser));
	const firstChatReadiness = useFirstChatReadiness(
		agentId,
		!(signedIn || teamId)
	);
	const ready = firstChatReadiness.readiness.state === "ready";
	const readyRef = useRef(ready);
	readyRef.current = ready;
	const [heldMessages, setHeldMessages] = useState<HeldMessage[]>([]);

	const holdFirstChatMessage = useCallback(
		(message: OutgoingMessage): boolean => {
			if (readyRef.current || cloudSelectionRef.current.mode === "cloud") {
				return false;
			}
			const id = `held-${Date.now()}-${Math.random().toString(36).slice(2)}`;
			setHeldMessages((previous) => [...previous, { ...message, id }]);
			return true;
		},
		[cloudSelectionRef]
	);

	useEffect(() => {
		if (!ready || heldMessages.length === 0) {
			return;
		}
		const attachments = heldMessages.flatMap((m) => m.attachments ?? []);
		setHeldMessages([]);
		handleSendRef.current({
			attachments: attachments.length > 0 ? attachments : undefined,
			content: heldMessages.map((m) => m.content).join("\n\n"),
			role: "user",
		});
	}, [ready, heldMessages, handleSendRef]);

	return {
		firstChatHeldTexts: heldMessages.map((m) => ({
			id: m.id,
			text: m.content,
		})),
		firstChatReadiness,
		holdFirstChatMessage,
	} as const;
}
