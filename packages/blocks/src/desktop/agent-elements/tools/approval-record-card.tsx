import {
	Cancel01Icon,
	Clock01Icon,
	SecurityCheckIcon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button";
import { cn } from "@ryu/ui/lib/utils";
import { memo, type ReactNode, useMemo } from "react";
import {
	type ApprovalAsk,
	type ApprovalCardState,
	type ApprovalI18n,
	type ApprovalOption,
	type ApprovalRequest,
	approvalAsk,
	approvalAskSubject,
	approvalI18n,
} from "../approval-record.ts";
import { CARD_CLASS } from "./consent-cards-shared.tsx";

export interface ApprovalRecordCardProps {
	/**
	 * The host's rendering of what the request would run. When given it
	 * stands in place of the card's own command block, so the card shows
	 * exactly what the composer prompt shows. Required for the buttons.
	 */
	callDetail?: ReactNode;
	className?: string;
	/** Answer the request. Given only while the user can answer it here. */
	onRespond?: (optionId: string | null) => void;
	request: ApprovalRequest;
	state: ApprovalCardState;
}

const LABEL_CLASS = "text-muted-foreground text-xs";

/** What is asked, as a whole translated heading. */
function headingText(ask: ApprovalAsk, tl: LiteralMessage): string {
	const subject = approvalAskSubject(ask);
	if (subject === "command") {
		return tl("Run a command");
	}
	return subject === "files" ? tl("Change files") : tl("Permission request");
}

/** The state in words: open, or what happened to the request. */
function stateText(state: ApprovalCardState, tl: LiteralMessage): string {
	switch (state) {
		case "pending":
			return tl("Approval required");
		case "waiting":
			return tl("Waiting for an answer");
		case "allowed":
			return tl("Allowed");
		case "always_allowed":
			return tl("Always allowed");
		case "denied":
			return tl("Denied");
		case "expired":
			return tl("Expired");
		default:
			return tl("No answer recorded");
	}
}

const STATE_CLASS = {
	allowed: "text-status-success",
	always_allowed: "text-status-success",
	denied: "text-status-destructive",
	expired: "text-muted-foreground",
	pending: "text-status-warning",
	unanswered: "text-muted-foreground",
	waiting: "text-muted-foreground",
} satisfies Record<ApprovalCardState, string>;

function stateIcon(state: ApprovalCardState) {
	if (state === "allowed" || state === "always_allowed") {
		return Tick02Icon;
	}
	if (state === "denied") {
		return Cancel01Icon;
	}
	return state === "pending" ? SecurityCheckIcon : Clock01Icon;
}

/**
 * A choice's label: Core's message for Ryu's own prompts, with the one-word
 * "Deny" catalogued here; a third-party agent's option keeps its own name.
 * The same rule as the composer prompt, so both places read alike.
 */
function optionLabel(
	option: ApprovalOption,
	i18n: ApprovalI18n | null,
	tl: LiteralMessage
): string {
	if (!i18n) {
		return option.name;
	}
	const label = i18n.optionLabels.get(option.optionId);
	if (label) {
		return label;
	}
	return option.kind === "reject_once" ? tl("Deny") : option.name;
}

function optionVariant(kind: string): "default" | "ghost" | "outline" {
	if (kind === "allow_once") {
		return "default";
	}
	return kind === "allow_always" ? "outline" : "ghost";
}

/**
 * One approval request in the transcript: what the agent asked to do, the
 * command or the files it named, and either the choices Core offers or what
 * happened to the request. The card stays where the agent asked, so the
 * transcript keeps the decision beside the tool call it was about.
 *
 * The agent's own text (title, command, paths) is shown as written and is
 * never translated.
 */
export const ApprovalRecordCard = memo(function ApprovalRecordCard({
	callDetail,
	className,
	onRespond,
	request,
	state,
}: ApprovalRecordCardProps) {
	const tl = useLiteralMessages();
	const ask = useMemo(() => approvalAsk(request.toolCall), [request.toolCall]);
	const i18n = useMemo(
		() => approvalI18n(request.toolCall, tl),
		[request.toolCall, tl]
	);
	const heading = headingText(ask, tl);
	const title = i18n?.title ?? ask.title;
	const hasCallDetail = callDetail !== undefined && callDetail !== null;
	// Buttons only beside the host's full view of the call: a person must not
	// approve from a card that shows less than the composer prompt.
	const answerable =
		state === "pending" && onRespond !== undefined && hasCallDetail;

	return (
		<section
			aria-label={heading}
			className={cn(CARD_CLASS, "w-full min-w-0 overflow-hidden", className)}
			data-approval-request={request.requestId}
			data-state={state}
			data-testid="approval-record-card"
		>
			<div className="flex items-start gap-2 px-3 pt-3 pb-2">
				<span
					aria-hidden="true"
					className="mt-0.5 flex size-5 shrink-0 items-center justify-center text-muted-foreground"
				>
					<HugeiconsIcon className="size-4" icon={SecurityCheckIcon} />
				</span>
				<div className="min-w-0 flex-1">
					<p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
						<span className="font-medium">{heading}</span>
						<span
							className={cn(
								"flex items-center gap-1 text-xs",
								STATE_CLASS[state]
							)}
							data-testid="approval-record-state"
						>
							<HugeiconsIcon
								aria-hidden="true"
								className="size-3.5 shrink-0"
								icon={stateIcon(state)}
							/>
							<span>{stateText(state, tl)}</span>
						</span>
					</p>
					{title ? (
						<p
							className="mt-0.5 break-words text-muted-foreground text-xs"
							data-ryu-i18n={i18n ? undefined : "off"}
							dir="auto"
						>
							{title}
						</p>
					) : null}
				</div>
			</div>
			{hasCallDetail ? (
				<div className="px-3 pb-2" data-testid="approval-record-call">
					{callDetail}
				</div>
			) : null}
			{ask.command && !hasCallDetail ? (
				<div className="px-3 pb-2">
					<p className={LABEL_CLASS}>{tl("Command")}</p>
					<pre
						className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted px-3 py-2 font-mono text-xs"
						data-ryu-i18n="off"
						dir="ltr"
					>
						{ask.command}
					</pre>
				</div>
			) : null}
			{ask.paths.length > 0 ? (
				<div className="px-3 pb-2">
					<p className={LABEL_CLASS}>{tl("Files")}</p>
					<ul
						className="mt-1 max-h-32 overflow-y-auto rounded-lg bg-muted px-3 py-2 font-mono text-xs"
						data-ryu-i18n="off"
						dir="ltr"
					>
						{ask.paths.map((path) => (
							<li className="break-all" key={path}>
								{path}
							</li>
						))}
					</ul>
				</div>
			) : null}
			{ask.inputTruncated ? (
				<p className="px-3 pb-2 text-muted-foreground text-xs">
					{tl("The full request was too large to keep here.")}
				</p>
			) : null}
			{answerable ? (
				<div className="flex flex-wrap items-center gap-2 border-border border-t px-3 py-2">
					{request.options.map((option) => (
						<Button
							data-approval-option={option.kind}
							key={option.optionId}
							onClick={() => onRespond(option.optionId)}
							size="sm"
							type="button"
							variant={optionVariant(option.kind)}
						>
							{optionLabel(option, i18n, tl)}
						</Button>
					))}
				</div>
			) : (
				<div className="pb-1" />
			)}
		</section>
	);
});
