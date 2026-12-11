"use client";

// The one trace of the access choice in the chat bar: a small label that reads
// "Full access" while the agent's current choice skips permission prompts.
//
// The choice itself is set in the agent editor (Permissions tab, Access). The
// chat bar carries no picker for it, so without this label nothing near the
// message box would say that the next message runs without asking first. It
// shows nothing to pick: pressing it opens the agent's Permissions tab.

import { AGENT_ACCESS_SETTING_ID } from "@ryu/blocks/desktop/agent-settings-search.ts";
import { useLiteralMessages } from "@ryu/i18n/react";

/** `openTab` arguments that open an agent's editor on its Access section. */
export function agentPermissionsTab(agent: { id: string; name?: string }) {
	return {
		options: {
			mountContext: { setting: AGENT_ACCESS_SETTING_ID },
			title: agent.name,
		},
		path: `/agents/${agent.id}/edit`,
	};
}

const LABEL_CLASS =
	"composer-full-access-label shrink-0 rounded-md px-1.5 py-0.5 font-medium text-status-warning text-xs";

export function ComposerFullAccessLabel({
	modeName,
	onOpen,
}: {
	/** The current choice as the agent names it ("Bypass permissions"). */
	modeName: string;
	/** Open the agent's Permissions tab. Omit where no tab can be opened. */
	onOpen?: () => void;
}) {
	const tl = useLiteralMessages();
	const title = tl(
		"This agent is set to {modeName}, so it acts without asking first. Change it in the agent's Permissions.",
		{ modeName }
	);
	if (!onOpen) {
		return (
			<span
				className={LABEL_CLASS}
				data-testid="composer-full-access-label"
				title={title}
			>
				Full access
			</span>
		);
	}
	return (
		<button
			className={`${LABEL_CLASS} hover:bg-muted/50`}
			data-testid="composer-full-access-label"
			onClick={onOpen}
			title={title}
			type="button"
		>
			Full access
		</button>
	);
}
