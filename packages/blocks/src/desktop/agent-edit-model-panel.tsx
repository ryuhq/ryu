"use client";

import { Add01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRichLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@ryu/ui/components/select";
import type { AgentSettingsFormProps } from "./agent-edit-form-types.ts";
import { AgentProviderField } from "./agent-edit-provider-field.tsx";
import {
	SettingsCard,
	SettingsGroup,
	SettingsItem,
	SettingsSection,
} from "./settings-items.tsx";

/** Whether the panel has anything besides the model and engine picker: the
 *  launch command, an engine's own config, the budget, routing, or the ACP
 *  sign-in and sessions. Decides whether a host that merged the picker into the
 *  instructions composer still gets a Model tab. */
export function hasAgentModelDetails(
	props: Pick<
		AgentSettingsFormProps,
		| "acpSessionPanel"
		| "budgetPanel"
		| "claudeConfig"
		| "codexConfig"
		| "gatewayRoutingConfig"
		| "piConfig"
		| "showAcpCommand"
	>
): boolean {
	return Boolean(
		props.showAcpCommand ||
			props.piConfig ||
			props.claudeConfig ||
			props.codexConfig ||
			props.budgetPanel ||
			props.gatewayRoutingConfig ||
			props.acpSessionPanel
	);
}

/**
 * The engine choice. With `providerRows` it is the node's whole catalog as a
 * list (ready and found first, the rest one click away), where picking a
 * provider that is not added yet sets it up; without them it is the plain
 * select over `engineOptions`. The link to the Store stays in both forms as
 * the way to remove or manage agents.
 *
 * A section of its own, because an editor whose instructions and model share
 * one composer shows it under that composer, without the rest of the panel.
 */
export function AgentProviderSection({
	props,
}: {
	props: AgentSettingsFormProps;
}) {
	const {
		onAddMoreAgentProviders,
		chatModel,
		chatModelPicker,
		engineOptions,
		onChatModelChange,
		onProviderPick,
		onProviderSetUp,
		providerRows,
		providerStatus,
		chatSlotDisabled,
	} = props;
	const plainSelect =
		engineOptions.length === 0 ? (
			<span className="text-muted-foreground text-xs">
				No options installed yet.
			</span>
		) : (
			<Select
				disabled={chatSlotDisabled}
				items={engineOptions.map((opt) => ({
					value: opt.id,
					label: opt.label,
				}))}
				onValueChange={(v) => onChatModelChange?.(v ?? "")}
				value={chatModel}
			>
				<SelectTrigger
					appearance="editor-row"
					className="w-64 shrink-0"
					id="slot-chat-model"
				>
					<SelectValue placeholder="Select chat model" />
				</SelectTrigger>
				<SelectContent>
					{engineOptions.map((opt) => (
						<SelectItem key={opt.id} value={opt.id}>
							{opt.label}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		);

	return (
		<SettingsSection
			caption="The engine and model used for all chat turns."
			title="Model & provider"
		>
			<SettingsGroup>
				{providerRows && !chatModelPicker ? (
					<SettingsItem bare title="Chat model">
						<AgentProviderField
							disabled={chatSlotDisabled}
							onPick={onProviderPick}
							onSetUp={onProviderSetUp}
							rows={providerRows}
							status={providerStatus}
							value={chatModel}
						/>
					</SettingsItem>
				) : (
					<SettingsItem
						actions={chatModelPicker ?? plainSelect}
						title="Chat model"
					/>
				)}
				{onAddMoreAgentProviders ? (
					<Button
						appearance="agent-integration-option"
						onClick={onAddMoreAgentProviders}
						type="button"
						variant="ghost"
					>
						<HugeiconsIcon className="size-4" icon={Add01Icon} />
						Add more agent providers
					</Button>
				) : null}
			</SettingsGroup>
		</SettingsSection>
	);
}

/** The engine/model panel: its own tab, or inline under Behavior in the simple
 *  editor. `withoutPicker` leaves out the model and engine picker, for a host
 *  whose instructions composer already carries it, so the same choice is not
 *  offered twice. */
export function AgentModelPanel({
	props,
	withoutPicker = false,
}: {
	props: AgentSettingsFormProps;
	withoutPicker?: boolean;
}) {
	const tlRich = useRichLiteralMessages();
	const {
		isLocked,
		showAcpCommand,
		acpCommand,
		acpSessionPanel,
		onAcpCommandChange,
		piConfig,
		claudeConfig,
		codexConfig,
		gatewayRoutingConfig,
		budgetPanel,
	} = props;

	return (
		<>
			{/* 2. Model & provider */}
			{withoutPicker ? null : <AgentProviderSection props={props} />}

			{showAcpCommand ? (
				<SettingsSection
					caption={tlRich(
						"Type the command that launches your agent on this computer. For example: <code>{first}</code>, <code>{second}</code>, or <code>{third}</code>.",
						{
							first: "goose acp",
							second: "opencode acp",
							third: "npx -y my-agent --acp",
						},
						{ code: (children) => <code>{children}</code> }
					)}
					title="Command to start your agent"
				>
					<SettingsCard>
						<label className="sr-only" htmlFor="acp-command">
							Command to start your agent
						</label>
						<input
							className="w-full rounded-lg border bg-card px-3 py-2 font-mono text-sm outline-none focus:ring-2 focus:ring-ring"
							disabled={isLocked}
							id="acp-command"
							onChange={(e) => onAcpCommandChange?.(e.target.value)}
							placeholder="goose acp"
							spellCheck={false}
							value={acpCommand}
						/>
					</SettingsCard>
				</SettingsSection>
			) : null}

			{piConfig}
			{claudeConfig}
			{codexConfig}
			{budgetPanel}
			{gatewayRoutingConfig}
			{acpSessionPanel}
		</>
	);
}
