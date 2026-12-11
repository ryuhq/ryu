"use client";

import type { ReactNode } from "react";
import type { AgentSettingsFormProps } from "./agent-edit-form-types.ts";
import { AGENT_ACCESS_SETTING_ID } from "./agent-settings-search.ts";
import { SettingsSection } from "./settings-items.tsx";

/** The props the Permissions tab reads. */
export type AgentPermissionsPanelProps = Pick<
	AgentSettingsFormProps,
	"accessPanel" | "executionPolicyPanel" | "isNew" | "trustedFoldersPanel"
>;

/** Whether a host supplied anything for the Permissions tab to show. */
export function hasAgentPermissions(
	props: AgentPermissionsPanelProps
): boolean {
	return Boolean(
		props.accessPanel || props.executionPolicyPanel || props.trustedFoldersPanel
	);
}

function Note({ children }: { children: ReactNode }) {
	return (
		<p className="px-3.5 text-muted-foreground text-xs leading-snug">
			{children}
		</p>
	);
}

/**
 * Permissions tab: what this agent may do, in three sections.
 *
 * 1. Access: the agent's own choice of when it asks before it acts (its
 *    permission mode and approval-like options). The host injects the picker
 *    and says where the value is kept (on the desktop it is a per-device pick,
 *    not part of the agent record).
 * 2. Safety profile: the lifecycle and safety profile card, which Core enforces
 *    on the tools Ryu provides.
 * 3. Folders: the folders trusted on the agent's computer, read only here.
 *
 * The headings and the sentences that say how the three relate live here, so
 * every host words them the same way; the bodies are injected because they
 * read and write through the host's own data layer.
 */
export function AgentPermissionsPanel({
	props,
}: {
	props: AgentPermissionsPanelProps;
}) {
	const { accessPanel, executionPolicyPanel, isNew, trustedFoldersPanel } =
		props;
	return (
		<>
			{accessPanel || isNew ? (
				<div data-setting-id={AGENT_ACCESS_SETTING_ID}>
					<SettingsSection
						caption="What this agent may do without asking you first."
						title="Access"
					>
						{accessPanel ?? (
							<Note>You can choose the access after you save this agent.</Note>
						)}
					</SettingsSection>
				</div>
			) : null}
			{executionPolicyPanel ? (
				<div data-setting-id="agent.safety-profile">
					<SettingsSection
						caption="Lifecycle decides whether this agent can run. The safety profile decides which of the tools Ryu provides it may use."
						title="Safety profile"
					>
						<div className="flex flex-col gap-2">
							{executionPolicyPanel}
							<Note>
								Access and the safety profile both apply. A tool that Ryu
								provides runs only when both allow it, so the stricter one
								decides. File edits and commands that an engine such as Claude
								Code or Codex runs itself follow Access and folder trust, not
								the safety profile.
							</Note>
						</div>
					</SettingsSection>
				</div>
			) : null}
			{trustedFoldersPanel ? (
				<div data-setting-id="agent.folders">
					<SettingsSection
						caption="The folders trusted on the computer that runs this agent."
						title="Folders"
					>
						<div className="flex flex-col gap-2">
							{trustedFoldersPanel}
							<Note>
								{
									'You trust a folder from the "Trust folder" notice in a chat. A trusted folder counts for every agent on that computer, not only this one.'
								}
							</Note>
						</div>
					</SettingsSection>
				</div>
			) : null}
		</>
	);
}
