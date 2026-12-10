import type { UIMessage } from "ai";
import { createRoot } from "react-dom/client";
import { AgentChat } from "../../components/agent-elements/agent-chat.tsx";
import { ChatDisplayPrefs } from "../../src/components/chat/ChatDisplayPrefsProvider.tsx";
import "../../src/index.css";

// Scratch proof page for chat video. Example content only.
const origin = window.location.origin;
const params = new URLSearchParams(window.location.search);
if (params.get("theme") === "dark") {
	document.documentElement.classList.add("dark");
}

const MESSAGES: (UIMessage & { createdAt: string })[] = [
	{
		createdAt: "2026-11-30T04:00:00.000Z",
		id: "user-video",
		parts: [
			{
				filename: "stage-spin.webm",
				mediaType: "video/webm",
				type: "file",
				url: `${origin}/chat-video-proof/stage-spin.webm`,
			},
			{ text: "Here's the stage spin from today. Thoughts?", type: "text" },
		],
		role: "user",
	},
	{
		createdAt: "2026-11-30T04:01:00.000Z",
		id: "agent-links",
		parts: [
			{
				text: `Looks great. Two references for the camera move:\n\nhttps://www.youtube.com/watch?v=aqz-KE-bpKQ\n\nand the slower orbit in this one:\n\nhttps://vimeo.com/76979871\n\nA link inside a sentence like https://youtu.be/aqz-KE-bpKQ stays a link. Your loop from yesterday:\n\n${origin}/chat-video-proof/dance-loop.webm`,
				type: "text",
			},
		],
		role: "assistant",
	},
	{
		createdAt: "2026-11-30T04:02:00.000Z",
		id: "agent-file",
		parts: [
			{ text: "Here is the cut with the new timing.", type: "text" },
			{
				filename: "dance-cut.webm",
				mediaType: "video/webm",
				type: "file",
				url: `${origin}/chat-video-proof/dance-loop.webm`,
			},
		],
		role: "assistant",
	},
	{
		createdAt: "2026-11-30T04:03:00.000Z",
		id: "user-broken",
		parts: [
			{
				filename: "launch-cut.mov",
				mediaType: "video/quicktime",
				type: "file",
				url: `${origin}/chat-video-proof/missing.mov`,
			},
			{ text: "This one won't open for me.", type: "text" },
		],
		role: "user",
	},
];

function Story() {
	return (
		<main className="h-screen bg-background text-foreground">
			<div className="mx-auto h-full max-w-[980px]">
				<ChatDisplayPrefs>
					<AgentChat
						conversationKey="chat-video-proof"
						currentUser={{ id: "me", name: "You" }}
						emptyStatePosition="center"
						messages={MESSAGES}
						onBranch={() => undefined}
						onEditMessage={() => undefined}
						onSend={() => undefined}
						onStop={() => undefined}
						status="ready"
					/>
				</ChatDisplayPrefs>
			</div>
		</main>
	);
}

const root = document.getElementById("root");
if (root) {
	createRoot(root).render(<Story />);
}
