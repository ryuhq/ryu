// Standalone browser story for the approval card in the transcript: the REAL
// desktop `MessageList` and `AssistantParts` drawing the two message parts
// Core sends (`data-ryu-permission`, the live prompt, and
// `data-ryu-permission-result`, the stored record), under the REAL desktop
// host (`ChatApprovalHost`).
//
// What needs a browser and not a unit test:
//
//   1. Place. The card must sit in the transcript at the tool call it belongs
//      to, drawn by the same loop that draws every other part.
//   2. Layout. A long command and long paths must wrap inside the card at
//      phone width instead of widening it, and the row of choices must wrap.
//   3. Both themes, and a right-to-left page.
//
// `?view=chat` (the default) is one live turn that asks to run a command. The
// buttons answer through the story's `respondToPermission`, which does what
// ChatPage's does (it records the answer and closes the open request) and
// then adds the record Core would send. "Reload" replaces the live message
// with what Core stores: the prompt part is gone, the record stays. The
// reloaded chat also reads its answers under another thread id, as a window
// that never saw the click would, so only the record can draw the outcome.
//
// `?view=states` shows every state side by side, each drawn from parts.
// `?view=before` is the same turn without the card, as it was drawn before.
//
// HARNESS LIMIT: no Core runs here. The parts have the shapes Core's own tests
// pin (`adapter_core/permission_record.rs`); the answer is recorded on the
// page, not posted to `/api/chat/permission`.

import { AssistantParts } from "@ryu/blocks/desktop/agent-elements/assistant-parts.tsx";
import { ChatDisplayPrefsProvider } from "@ryu/blocks/desktop/agent-elements/chat-display-prefs.tsx";
import { ToolRenderer } from "@ryu/blocks/desktop/agent-elements/tools/tool-renderer.tsx";
import {
	type ComponentProps,
	type ReactNode,
	useCallback,
	useMemo,
	useState,
} from "react";
import { createRoot } from "react-dom/client";
import { MessageList } from "../../components/agent-elements/message-list.tsx";
import {
	ChatApprovalHost,
	type ChatApprovalScope,
	recordApprovalAnswer,
} from "../../src/components/chat/approval-card-host.tsx";
import { answeredPermissionKey } from "../../src/store/useInterfaceDetailStore.ts";
import "../../src/index.css";

type Messages = ComponentProps<typeof MessageList>["messages"];
type Message = Messages[number];
type Part = NonNullable<Message["parts"]>[number];

const NODE = "http://127.0.0.1:7980";
const THREAD = "conv-story";

const OPTIONS = [
	{ kind: "allow_once", name: "Allow once", optionId: "once" },
	{ kind: "allow_always", name: "Always allow", optionId: "always" },
	{ kind: "reject_once", name: "Deny", optionId: "no" },
];

const COMMAND = "rm -rf apps/desktop/dist && bun run build";
const COMMAND_CALL = {
	kind: "execute",
	rawInput: { command: COMMAND, cwd: "/work/ryu" },
	title: "remove the old build output and build again",
	toolCallId: "call-build",
};
const EDIT_CALL = {
	fields: {
		kind: "edit",
		locations: [
			{ line: 12, path: "apps/desktop/src/pages/ChatPage.tsx" },
			{ path: "apps/desktop/src/pages/ChatPage.test.tsx" },
		],
		title: "Edit ChatPage.tsx and its test",
	},
	toolCallId: "call-edit",
};
// One of Ryu's own prompts: Core sends whole localizable sentences.
const OWN_CALL = {
	i18n: {
		options: {
			allow_once: { args: {}, message: "Allow once" },
			allow_session: { args: {}, message: "Allow for this chat" },
		},
		title: {
			args: { name: "Research helper" },
			message: "Change the agent {name}",
		},
	},
	kind: "agent_builder.configure",
	title: "configure agent",
};
const OWN_OPTIONS = [
	{ kind: "allow_once", name: "allow_once", optionId: "allow_once" },
	{ kind: "allow_always", name: "allow_session", optionId: "allow_session" },
	{ kind: "reject_once", name: "reject_once", optionId: "reject_once" },
];
// A call of Ryu's own API. Core names the endpoint in `i18n.detail`, and the
// choice for the chat covers every later call to that endpoint, so the card
// must show the same rows as the prompt above the message box.
const API_CALL = {
	i18n: {
		detail: "POST /api/mcp/servers",
		options: {
			allow_once: { args: {}, message: "Allow once" },
			allow_session: { args: {}, message: "Allow for this chat" },
		},
		title: { args: {}, message: "Change a Ryu setting" },
	},
	kind: "other",
	rawInput: {
		body: {
			command: "npx",
			env: { API_KEY: "story-value-that-must-stay-hidden" },
			name: "files",
		},
	},
	title: "ryu api call",
};
const LONG_CALL = {
	inputTruncated: true,
	kind: "execute",
	locations: [
		{
			path: "/Users/dev/projects/ryu-private/packages/blocks/src/desktop/agent-elements/tools/a-very-long-file-name-that-keeps-going-and-going.generated.snapshot.test.tsx",
		},
	],
	rawInput: {
		command:
			'find . -name "*.snap" -not -path "./node_modules/*" -print0 | xargs -0 -I{} sh -c \'sha256sum "{}" >> /tmp/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.txt\'',
	},
	title:
		"hash every snapshot file in the repository so the two runs can be compared afterwards",
};

function prompt(requestId: string, toolCall: object, options = OPTIONS): Part {
	return {
		data: { options, requestId, toolCall },
		type: "data-ryu-permission",
	};
}

function record(
	requestId: string,
	toolCall: object,
	status: string,
	optionKind: string | null = null,
	options = OPTIONS
): Part {
	return {
		data: { optionKind, options, requestId, status, toolCall },
		type: "data-ryu-permission-result",
	};
}

function assistant(id: string, parts: Part[]): Message {
	return { id, parts, role: "assistant" };
}

function scope(
	activeRequestId: string | null,
	respondToPermission: ChatApprovalScope["respondToPermission"]
): ChatApprovalScope {
	return {
		activePermission: activeRequestId ? { requestId: activeRequestId } : null,
		chatTarget: { url: NODE },
		convId: THREAD,
		draftConvId: { current: THREAD },
		effectiveStatus: "streaming",
		respondToPermission,
	};
}

function ignore() {
	return undefined;
}

// ── view=chat ───────────────────────────────────────────────────────────────

const USER: Message = {
	id: "story-user",
	parts: [
		{ text: "Rebuild the desktop app from a clean folder.", type: "text" },
	],
	role: "user",
};
const LIVE_PARTS: Part[] = [
	{ text: "I will clear the old build output first.", type: "text" },
	{
		input: { command: COMMAND },
		state: "input-available",
		toolCallId: "call-build",
		type: "tool-Bash",
	},
	prompt("perm-1", COMMAND_CALL),
];

/** What Core's record says for the option the user chose. */
function outcome(optionId: string | null) {
	const chosen = OPTIONS.find((option) => option.optionId === optionId);
	return {
		optionKind: chosen?.kind ?? null,
		status: chosen?.kind.startsWith("allow") ? "approved" : "rejected",
	};
}

function ChatView() {
	const [parts, setParts] = useState<Part[]>(LIVE_PARTS);
	const [open, setOpen] = useState<string | null>("perm-1");
	const [reloaded, setReloaded] = useState(false);
	const [sent, setSent] = useState<string[]>([]);

	const respond = useCallback((requestId: string, optionId: string | null) => {
		// What ChatPage's respondToPermission does, minus the POST to Core.
		recordApprovalAnswer(
			answeredPermissionKey({ nodeUrl: NODE, requestId, threadId: THREAD }),
			optionId
		);
		setOpen(null);
		setSent((earlier) => [...earlier, `${requestId}:${optionId ?? "none"}`]);
		// Core's record of the outcome arrives with the turn's next event.
		const { optionKind, status } = outcome(optionId);
		window.setTimeout(() => {
			setParts((current) => [
				...current,
				record(requestId, COMMAND_CALL, status, optionKind),
			]);
		}, 200);
	}, []);

	// After a reload the message holds what Core stored: no prompt part, and
	// the record, still `pending` when the turn ended before an answer.
	const reload = () => {
		setParts((current) => {
			const kept = current.filter(
				(part) => part.type !== "data-ryu-permission"
			);
			return kept.some((part) => part.type === "data-ryu-permission-result")
				? kept
				: [...kept, record("perm-1", COMMAND_CALL, "pending")];
		});
		setOpen(null);
		setReloaded(true);
	};

	const messages = useMemo<Messages>(
		() => [USER, assistant("story-assistant", parts)],
		[parts]
	);
	const host = useMemo(
		() => ({
			...scope(open, respond),
			convId: reloaded ? `${THREAD}-reloaded` : THREAD,
			effectiveStatus: reloaded ? "ready" : "streaming",
		}),
		[open, reloaded, respond]
	);

	return (
		<main className="flex h-screen flex-col bg-background text-foreground">
			<div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col p-3 sm:p-6">
				<section className="min-h-0 flex-1" data-testid="story-transcript">
					<ChatApprovalHost scope={host}>
						<MessageList
							currentUser={{ id: "me", name: "You" }}
							initialScrollBehavior="top"
							messages={messages}
							status={reloaded ? "ready" : "streaming"}
						/>
					</ChatApprovalHost>
				</section>
				<footer className="flex items-center gap-3 pt-2 text-muted-foreground text-xs">
					<button
						className="rounded-md border border-border px-2 py-1"
						data-testid="story-reload"
						onClick={reload}
						type="button"
					>
						Reload
					</button>
					<output data-testid="story-sent">{sent.join(",")}</output>
					<output data-testid="story-prompt-parts">
						{parts.filter((part) => part.type === "data-ryu-permission").length}
					</output>
					<output data-testid="story-record-parts">
						{
							parts.filter((part) => part.type === "data-ryu-permission-result")
								.length
						}
					</output>
				</footer>
			</div>
		</main>
	);
}

// ── view=before ─────────────────────────────────────────────────────────────

// The same live turn as the transcript drew it before this card existed: the
// prompt part draws nothing there, the request is only above the message box.
const BEFORE_MESSAGES: Messages = [
	USER,
	assistant(
		"story-assistant",
		LIVE_PARTS.filter((part) => part.type !== "data-ryu-permission")
	),
];

function BeforeView() {
	return (
		<main className="flex h-screen flex-col bg-background text-foreground">
			<div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col p-3 sm:p-6">
				<section className="min-h-0 flex-1" data-testid="story-before">
					<MessageList
						currentUser={{ id: "me", name: "You" }}
						initialScrollBehavior="top"
						messages={BEFORE_MESSAGES}
						status="streaming"
					/>
				</section>
			</div>
		</main>
	);
}

// ── view=states ─────────────────────────────────────────────────────────────

interface PaneProps {
	/** The request this pane's host can answer, when it has a host. */
	active?: string;
	dir?: "rtl";
	hostless?: boolean;
	id: string;
	label: string;
	parts: Part[];
	streaming?: boolean;
}

function Pane({
	active,
	dir,
	hostless = false,
	id,
	label,
	parts,
	streaming = false,
}: PaneProps) {
	const message = useMemo(() => assistant(`${id}-message`, parts), [id, parts]);
	const transcript = (
		<AssistantParts
			deferTurnEndCards={false}
			groupPosition="single"
			isLast
			isStreaming={streaming}
			msg={message}
			suppressQuestionTool={false}
			ToolRendererComponent={ToolRenderer}
		/>
	);
	const host = useMemo(() => scope(active ?? null, ignore), [active]);
	return (
		<section className="flex flex-col gap-2" data-testid={id} dir={dir}>
			<h2 className="text-muted-foreground text-xs">{label}</h2>
			{hostless ? (
				transcript
			) : (
				<ChatApprovalHost scope={host}>{transcript}</ChatApprovalHost>
			)}
		</section>
	);
}

const PANES: PaneProps[] = [
	{
		active: "s-command",
		id: "story-pending-command",
		label: "Asked to run a command, open",
		parts: [prompt("s-command", COMMAND_CALL)],
		streaming: true,
	},
	{
		active: "s-files",
		id: "story-pending-files",
		label: "Asked to change files, open",
		parts: [prompt("s-files", EDIT_CALL)],
		streaming: true,
	},
	{
		active: "s-own",
		id: "story-pending-own",
		label: "One of Ryu's own prompts, open",
		parts: [prompt("s-own", OWN_CALL, OWN_OPTIONS)],
		streaming: true,
	},
	{
		active: "s-api",
		id: "story-pending-api",
		label: "A call of Ryu's own API, open",
		parts: [prompt("s-api", API_CALL, OWN_OPTIONS)],
		streaming: true,
	},
	{
		hostless: true,
		id: "story-waiting",
		label: "Open, on a surface that cannot answer",
		parts: [prompt("s-waiting", COMMAND_CALL)],
		streaming: true,
	},
	{
		id: "story-allowed",
		label: "After Allow once (stored record)",
		parts: [record("s-allowed", COMMAND_CALL, "approved", "allow_once")],
	},
	{
		id: "story-always-allowed",
		label: "After Always allow (stored record)",
		parts: [record("s-always", EDIT_CALL, "approved", "allow_always")],
	},
	{
		id: "story-denied",
		label: "After Deny (stored record)",
		parts: [record("s-denied", COMMAND_CALL, "rejected", "reject_once")],
	},
	{
		id: "story-expired",
		label: "Nobody answered for ten minutes (stored record)",
		parts: [record("s-expired", COMMAND_CALL, "expired")],
	},
	{
		id: "story-unanswered",
		label: "The turn ended while the request was open (stored record)",
		parts: [record("s-unanswered", EDIT_CALL, "pending")],
	},
	{
		id: "story-long",
		label: "Long command and path, input too large to store",
		parts: [record("s-long", LONG_CALL, "rejected", "reject_once")],
	},
	{
		active: "s-rtl",
		dir: "rtl",
		id: "story-rtl",
		label: "Right to left",
		parts: [prompt("s-rtl", EDIT_CALL)],
		streaming: true,
	},
];

function StatesView() {
	return (
		<main className="min-h-screen bg-background p-3 text-foreground sm:p-6">
			<div className="mx-auto flex max-w-2xl flex-col gap-6">
				{PANES.map((pane) => (
					<Pane key={pane.id} {...pane} />
				))}
			</div>
		</main>
	);
}

function Story({ children }: { children: ReactNode }) {
	return (
		<ChatDisplayPrefsProvider value={{ hideToolDetail: false }}>
			{children}
		</ChatDisplayPrefsProvider>
	);
}

const query = new URLSearchParams(window.location.search);
// `?theme=dark` paints the dark tokens from the first frame, so a screenshot
// never catches a colour transition half way.
if (query.get("theme") === "dark") {
	document.documentElement.classList.add("dark");
}

function View() {
	const view = query.get("view");
	if (view === "states") {
		return <StatesView />;
	}
	return view === "before" ? <BeforeView /> : <ChatView />;
}

const root = document.getElementById("root");
if (root) {
	createRoot(root).render(
		<Story>
			<View />
		</Story>
	);
}
