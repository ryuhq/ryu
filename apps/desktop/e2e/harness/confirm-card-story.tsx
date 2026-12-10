// Standalone browser story for the confirm card (Core's `confirm_action`): the
// REAL `ToolRenderer` draws Question tool parts shaped exactly as Core posts
// them, inside the REAL `ConfirmCardHostProvider`, so the path from a tool
// part to a pressed button is the one a chat runs.
//
// What needs a browser and not a unit test:
//
//   1. Layout. The card holds a title, up to eight facts, a Markdown preview
//      and up to four agent-named buttons. Whether a long address wraps, a
//      long preview folds and four buttons wrap at phone width is geometry.
//   2. Both themes, and right-to-left text.
//   3. The two-press guard of a danger button runs on real click timing.
//
// HARNESS LIMIT: the host is a recording fake. It shows what the card handed
// to `questionTool.onAnswers` and answers nothing. The real host posts that
// payload to Core (`/api/chat/question`), which the Core tests cover.

import { ConfirmCardHostProvider } from "@ryu/blocks/desktop/agent-elements/confirm/confirm-host-context.tsx";
import { formatAsyncQuestionAnswer } from "@ryu/blocks/desktop/agent-elements/question/async-question.ts";
import { ToolRenderer } from "@ryu/blocks/desktop/agent-elements/tools/tool-renderer.tsx";
import type { AgentChatProps } from "@ryu/blocks/desktop/agent-elements/types.ts";
import { type ReactNode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";

type QuestionTool = NonNullable<AgentChatProps["questionTool"]>;

interface Button {
	confirm?: boolean;
	id: string;
	label: string;
	note?: boolean;
	style: string;
}

interface Confirm {
	buttons: Button[];
	danger: boolean;
	description?: string;
	fields: { label: string; value: string }[];
	preview?: string;
	title: string;
}

const EMAIL_BUTTONS: Button[] = [
	{ id: "send", label: "Send", style: "primary" },
	{ id: "edit", label: "Edit", note: true, style: "secondary" },
	{ id: "keep_draft", label: "Keep draft", style: "ghost" },
];

const EMAIL: Confirm = {
	buttons: EMAIL_BUTTONS,
	danger: false,
	description: "Reply to her question about the March invoice.",
	fields: [
		{ label: "To", value: "dana.whitfield@example.com" },
		{ label: "Cc", value: "accounts@example.com" },
		{ label: "From", value: "you@example.com" },
		{ label: "Subject", value: "Re: Invoice 42 for March" },
	],
	preview:
		"Hi Dana,\n\nthe invoice for March is **attached**. Two things changed since the draft:\n\n- the hosting line now covers the whole quarter\n- the total is **1,240.00 EUR**\n\nBest,\nSam",
	title: "Send this email to Dana?",
};

const LONG: Confirm = {
	buttons: [
		{ id: "post_now", label: "Post now", style: "primary" },
		{
			id: "schedule",
			label: "Schedule for tomorrow at 09:00",
			style: "secondary",
		},
		{ id: "edit", label: "Edit", note: true, style: "secondary" },
		{ id: "keep_draft", label: "Keep as a draft", style: "ghost" },
	],
	danger: false,
	description:
		"This goes to the public channel, where everyone in the workspace can read it.",
	fields: [
		{ label: "Channel", value: "#announcements" },
		{ label: "Workspace", value: "Northwind Traders" },
		{ label: "Posting as", value: "Sam Okafor" },
		{ label: "Audience", value: "214 members" },
		{
			label: "Link",
			value:
				"https://example.com/releases/2026/11/a-very-long-release-notes-address-without-any-space-to-break-on",
		},
		{ label: "Attachments", value: "release-notes.pdf, roadmap.png" },
		{ label: "Mentions", value: "@channel" },
		{ label: "Time zone", value: "Asia/Singapore" },
	],
	preview: [
		"## Release 4.2 is out",
		"",
		"The team shipped **Release 4.2** this morning. Here is what changed.",
		"",
		...Array.from(
			{ length: 14 },
			(_, index) =>
				`${index + 1}. Change number ${index + 1} makes one more part of the product faster and easier to use.`
		),
		"",
		"Thank you to everyone who tested the beta.",
	].join("\n"),
	title: "Post this announcement to #announcements?",
};

const DANGER: Confirm = {
	buttons: [
		{ confirm: true, id: "delete", label: "Delete 3 files", style: "danger" },
		{ id: "keep", label: "Keep them", style: "ghost" },
	],
	danger: true,
	description: "Deleted files do not go to the recycle bin.",
	fields: [
		{ label: "Folder", value: "Documents/Taxes/2024" },
		{ label: "Files", value: "receipts-q1.pdf, receipts-q2.pdf, notes.txt" },
	],
	title: "Delete 3 files for good?",
};

const RTL: Confirm = {
	buttons: [
		{ id: "send", label: "إرسال", style: "primary" },
		{ id: "edit", label: "تعديل", note: true, style: "secondary" },
		{ id: "keep_draft", label: "حفظ كمسودة", style: "ghost" },
	],
	danger: false,
	description: "رد على سؤالها حول فاتورة شهر مارس.",
	fields: [
		{ label: "إلى", value: "dana@example.com" },
		{ label: "الموضوع", value: "فاتورة شهر مارس" },
	],
	preview: "مرحبا دانا،\n\nالفاتورة **مرفقة** بهذه الرسالة.\n\nمع التحية،\nسام",
	title: "هل أرسل هذه الرسالة إلى دانا؟",
};

function question(confirm: Confirm) {
	return {
		id: "q-0",
		kind: "single" as const,
		options: confirm.buttons.map(({ id, label }) => ({ id, label })),
		title: confirm.title,
	};
}

/** A Question tool part as Core's `confirm_action` posts it. */
function part(
	toolCallId: string,
	confirm: Confirm,
	extra: { async?: boolean; output?: unknown; state?: string } = {}
) {
	return {
		input: {
			async: extra.async ?? false,
			confirm,
			questionIndex: 1,
			questions: [question(confirm)],
			toolCallId,
			totalQuestions: 1,
		},
		output: extra.output,
		state: extra.state ?? "input-available",
		toolCallId,
		type: "tool-Question",
	};
}

const DEFERRED_OUTPUT = {
	deferred: true,
	message:
		"The user is not available right now. This question stays open; their answer will arrive later as a new message.",
};

/** Core's stored result for a pressed button, wrapped as history returns it. */
function stored(buttonId: string, label: string, style: string, note?: string) {
	const answer = { kind: "single", selectedIds: [buttonId], text: note };
	return {
		output: {
			answers: [answer],
			confirm: {
				answeredAt: "2026-11-19T13:04:00+00:00",
				buttonId,
				label,
				note,
				style,
			},
		},
		status: "completed",
	};
}

const PARTS = {
	danger: part("story-danger", DANGER),
	deferred: part("story-deferred", EMAIL, {
		async: true,
		output: DEFERRED_OUTPUT,
		state: "output-available",
	}),
	edited: part("story-edited", EMAIL, {
		output: stored("edit", "Edit", "secondary", "Shorter, and say thank you."),
		state: "output-available",
	}),
	email: part("story-email", EMAIL),
	later: part("story-later", EMAIL, {
		async: true,
		output: DEFERRED_OUTPUT,
		state: "output-available",
	}),
	long: part("story-long", LONG),
	rtl: part("story-rtl", RTL),
	sent: part("story-sent", EMAIL, {
		output: stored("send", "Send", "primary"),
		state: "output-available",
	}),
	unanswered: part("story-unanswered", DANGER),
};

// The transcript the cards sit in. The newest assistant message holds the
// cards a turn can still wait on; `unanswered` belongs to an older turn that
// ended, and `later` was answered by the user message after it.
const MESSAGES = [
	{ id: "a0", parts: [PARTS.unanswered, PARTS.later], role: "assistant" },
	{
		id: "u1",
		parts: [
			{
				text: formatAsyncQuestionAnswer(
					"story-later",
					[question(EMAIL)],
					[{ kind: "single", selectedIds: ["keep_draft"] }]
				),
				type: "text",
			},
		],
		role: "user",
	},
	{
		id: "a1",
		parts: [
			PARTS.email,
			PARTS.long,
			PARTS.danger,
			PARTS.rtl,
			PARTS.sent,
			PARTS.edited,
			PARTS.deferred,
		],
		role: "assistant",
	},
] as unknown as AgentChatProps["messages"];

function Pane({
	children,
	id,
	label,
}: {
	children: ReactNode;
	id: string;
	label: string;
}) {
	return (
		<section className="flex flex-col gap-2" data-testid={id}>
			<h2 className="text-muted-foreground text-xs">{label}</h2>
			{children}
		</section>
	);
}

const PANES: { id: keyof typeof PARTS; label: string }[] = [
	{ id: "email", label: "Outgoing email, waiting" },
	{ id: "long", label: "Long preview, eight facts, four buttons" },
	{ id: "danger", label: "Danger, waiting" },
	{ id: "rtl", label: "Right-to-left text" },
	{ id: "sent", label: "After Send (Core's record, as after a reload)" },
	{ id: "edited", label: "After Edit with a note" },
	{ id: "deferred", label: "The agent moved on, the card still waits" },
	{ id: "later", label: "Answered later by a message" },
	{ id: "unanswered", label: "The turn ended with no answer" },
];

function App() {
	const [recorded, setRecorded] = useState<string[]>([]);
	const questionTool = useMemo<QuestionTool>(
		() => ({
			onAnswers: (payload) => {
				setRecorded((current) => [
					...current,
					JSON.stringify({
						answers: payload.answers,
						async: payload.async,
						toolCallId: payload.toolCallId,
					}),
				]);
			},
		}),
		[]
	);
	return (
		<div className="min-h-screen bg-background p-4 text-foreground sm:p-6">
			<div className="mx-auto flex max-w-2xl flex-col gap-6">
				<ConfirmCardHostProvider
					messages={MESSAGES}
					questionTool={questionTool}
				>
					{PANES.map((pane) => (
						<Pane id={`story-${pane.id}`} key={pane.id} label={pane.label}>
							<ToolRenderer part={PARTS[pane.id]} />
						</Pane>
					))}
				</ConfirmCardHostProvider>
				<Pane id="story-read-only" label="A chat that cannot answer">
					<ToolRenderer chatStatus="streaming" part={PARTS.email} />
				</Pane>
				<Pane id="story-recorded" label="What the cards handed to the host">
					<ul className="flex flex-col gap-1 font-mono text-xs">
						{recorded.map((line) => (
							<li data-testid="story-answer" key={line}>
								{line}
							</li>
						))}
					</ul>
				</Pane>
			</div>
		</div>
	);
}

// `?theme=dark` paints the dark tokens from the first frame, so a screenshot
// never catches a colour transition half way.
if (new URLSearchParams(window.location.search).get("theme") === "dark") {
	document.documentElement.classList.add("dark");
}

const root = document.getElementById("root");
if (root) {
	createRoot(root).render(<App />);
}
