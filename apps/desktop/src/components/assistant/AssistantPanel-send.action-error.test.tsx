// A composer turn that cannot be sent says so in a toast: the composer has
// already cleared, so a silent failure would lose the message without a word.

import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { UIMessage } from "ai";
import type { AssistantBuilderSession } from "@/src/store/useAssistantStore.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

interface Shown {
	description?: string;
	title: string;
}
const shown: Shown[] = [];
mock.module("@ryu/ui/components/sileo.tsx", () => ({
	toast: {
		error: (options: Shown) => {
			shown.push(options);
			return "toast";
		},
	},
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useAssistantSend } = await import("./AssistantPanel-send.ts");

const notReached = (): never => {
	throw new Error("not reached in this test");
};
const notReady: AssistantBuilderSession = {
	conversationId: "builder-thread",
	kind: "agent",
	onChanged: notReached,
	resolveId: () => Promise.resolve(null),
	snapshot: "",
	targetId: null,
	targetName: "New agent",
};
const messages: UIMessage[] = [];
let send: ((msg: { role: "user"; content: string }) => void) | null = null;

function Harness() {
	const { handleSend } = useAssistantSend({
		activeConvId: "builder-thread",
		activeConvIdRef: { current: "builder-thread" },
		builderRef: { current: notReady },
		convId: "builder-thread",
		convIdRef: { current: "builder-thread" },
		createConversation: notReached,
		effectiveContextRef: { current: [] },
		genericRuntime: { agentId: "ryu" },
		messages,
		seedTitleFromFirstMessage: notReached,
		sendMessage: notReached,
		setActiveConversationId: notReached,
		setConversationId: notReached,
		takeClipTextRef: { current: () => "" },
		takeImagesRef: { current: () => undefined },
		targetIdRef: { current: null },
	});
	send = handleSend;
	return null;
}

afterEach(() => {
	shown.length = 0;
	document.body.innerHTML = "";
});

test("a turn the builder session cannot take shows why", async () => {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => root.render(<Harness />));
	await act(async () => {
		send?.({ content: "make me an agent", role: "user" });
		await Bun.sleep(10);
	});
	expect(shown).toHaveLength(1);
	expect(shown[0]?.title).toBe("Couldn't send your message");
	expect(shown[0]?.description).toBe("This builder session isn't ready yet.");
	await act(async () => root.unmount());
});
