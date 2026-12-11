import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { ToolApprovalCode } from "@ryu/ui/components/agents/tool-approval.tsx";
import { memo, useMemo } from "react";
import type { AcpPermissionOption } from "@/src/lib/api/acp.ts";
import {
	ENDPOINT_ROW_ID,
	type PermissionCallRow,
	type PermissionCallSummary,
	standingChoice,
	summarizePermissionCall,
} from "./permission-call-summary.ts";
import { readPermissionToolFields } from "./permission-contract.ts";
import { type PermissionI18n, readPermissionI18n } from "./permission-i18n.ts";

// The rows that say what a permission prompt would run. One rendering for the
// two places a person can answer a prompt, the composer prompt and the
// approval card in the transcript, so neither shows less than the other
// (permission-call-summary.ts holds the rule for what is shown).

/**
 * A choice's label: Core's message for Ryu's own prompts, with the one-word
 * "Deny" catalogued here (Core's extractor skips one-word sources); a
 * third-party agent's option keeps its own name.
 */
export function permissionOptionLabel(
	option: Pick<AcpPermissionOption, "kind" | "name" | "optionId">,
	i18n: PermissionI18n | null,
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

const ROW_CLASS =
	"grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] items-start gap-3 text-xs";
const VALUE_CLASS =
	"max-h-24 min-w-0 overflow-y-auto break-words font-mono text-foreground";

function CallRow({ row, label }: { label: string; row: PermissionCallRow }) {
	return (
		<div className={ROW_CLASS}>
			<dt className="text-muted-foreground">{label}</dt>
			<dd className={VALUE_CLASS}>{row.value}</dd>
		</div>
	);
}

export interface PermissionCallRowsProps {
	/** The label of the choice that also covers later calls, or `null`. */
	standingLabel: string | null;
	summary: PermissionCallSummary;
}

/**
 * The always visible part of a call: the shell command in full, the fixed
 * rows of a Ryu API call, and the sentence that says what a chat-wide choice
 * covers. Draws nothing for a prompt that has none of them.
 */
export const PermissionCallRows = memo(function PermissionCallRows({
	standingLabel,
	summary,
}: PermissionCallRowsProps) {
	const tl = useLiteralMessages();
	const { command } = summary;
	if (!command && summary.call.length === 0) {
		return null;
	}
	return (
		<div className="grid gap-2">
			{/* Always show the command: it is what the user is approving, and the
			    title/description above are agent-supplied text. */}
			{command ? <ToolApprovalCode code={command} language="bash" /> : null}
			{summary.call.length > 0 ? (
				<dl
					className="grid gap-2 rounded-lg bg-muted p-3"
					data-permission-call=""
				>
					{summary.call.map((row) => (
						<CallRow
							key={row.id}
							label={row.id === ENDPOINT_ROW_ID ? tl("Endpoint") : row.label}
							row={row}
						/>
					))}
				</dl>
			) : null}
			{standingLabel ? (
				<p className="text-status-warning text-xs leading-5">
					{tl(
						"“{choice}” also allows every later call to this endpoint in this chat, with any arguments and without asking again.",
						{ choice: standingLabel }
					)}
				</p>
			) : null}
		</div>
	);
});

export interface PermissionCallDetailProps {
	options: readonly AcpPermissionOption[];
	toolCall: unknown;
}

/**
 * Everything the composer prompt shows about a call, for a surface that has
 * only the tool call and its options: the always visible rows, then every
 * other field behind "View details" with the same masking and caps.
 */
export const PermissionCallDetail = memo(function PermissionCallDetail({
	options,
	toolCall,
}: PermissionCallDetailProps) {
	const tl = useLiteralMessages();
	const fields = useMemo(() => readPermissionToolFields(toolCall), [toolCall]);
	const i18n = useMemo(() => readPermissionI18n(toolCall, tl), [toolCall, tl]);
	const summary = useMemo(
		() => summarizePermissionCall(i18n?.detail ?? null, fields.rawInput),
		[fields, i18n]
	);
	const standing = standingChoice(summary, options);
	if (
		!summary.command &&
		summary.call.length === 0 &&
		summary.details.length === 0
	) {
		return null;
	}
	return (
		<div className="grid gap-2" data-testid="permission-call-detail">
			<PermissionCallRows
				standingLabel={
					standing ? permissionOptionLabel(standing, i18n, tl) : null
				}
				summary={summary}
			/>
			{summary.details.length > 0 ? (
				<details className="text-xs">
					<summary className="cursor-pointer text-muted-foreground">
						{tl("View details")}
					</summary>
					<dl className="mt-2 grid gap-2 rounded-lg bg-muted p-3">
						{summary.details.map((row) => (
							<CallRow key={row.id} label={row.label} row={row} />
						))}
					</dl>
				</details>
			) : null}
		</div>
	);
});
