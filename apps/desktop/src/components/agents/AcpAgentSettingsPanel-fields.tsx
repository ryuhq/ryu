// apps/desktop/src/components/agents/AcpAgentSettingsPanel-fields.tsx
//
// Form rows shared by AcpAgentSettingsPanel.

import { useFullAccessSelectionGuard } from "@ryu/blocks/composer/full-access-warning.tsx";
import { Input } from "@ryu/ui/components/input.tsx";
import {
	NativeSelect,
	NativeSelectOption,
} from "@ryu/ui/components/native-select.tsx";
import { Textarea } from "@ryu/ui/components/textarea.tsx";
import { useId } from "react";
import { SettingsItem } from "@/src/components/settings/shared/settings-items.tsx";
import type { Choice } from "./AcpAgentSettingsPanel-draft.ts";

export function TextRow({
	description,
	label,
	multiline,
	onChange,
	placeholder,
	value,
	disabled,
}: {
	description: string;
	disabled: boolean;
	label: string;
	multiline?: boolean;
	onChange: (value: string) => void;
	placeholder?: string;
	value: string;
}) {
	const id = useId();
	return (
		<SettingsItem
			description={description}
			title={<label htmlFor={id}>{label}</label>}
		>
			{multiline ? (
				<Textarea
					disabled={disabled}
					id={id}
					onChange={(event) => onChange(event.target.value)}
					placeholder={placeholder}
					rows={3}
					spellCheck={false}
					value={value}
					variant="code-caption"
				/>
			) : (
				<Input
					disabled={disabled}
					id={id}
					onChange={(event) => onChange(event.target.value)}
					placeholder={placeholder}
					spellCheck={false}
					value={value}
					variant="code-caption"
				/>
			)}
		</SettingsItem>
	);
}

export function ChoiceSelect({
	ariaLabel,
	choices,
	disabled,
	onChange,
	value,
}: {
	ariaLabel: string;
	choices: Choice[];
	disabled: boolean;
	onChange: (value: string) => void;
	value: string;
}) {
	return (
		<NativeSelect
			aria-label={ariaLabel}
			disabled={disabled}
			onChange={(event) => onChange(event.target.value)}
			value={value}
		>
			<NativeSelectOption value="">Agent default</NativeSelectOption>
			{choices.map((choice) => (
				<NativeSelectOption key={choice.id} value={choice.id}>
					{choice.name}
				</NativeSelectOption>
			))}
		</NativeSelect>
	);
}

/**
 * A {@link ChoiceSelect} for a session default that can skip permission prompts
 * (the default mode, or an approval-like option).
 *
 * A pick goes through the full access confirm of the nearest
 * `FullAccessSelectionProvider`, the same one the agent's Access picker uses,
 * with the same test of what counts (`isFullAccessEquivalent`). Any other value
 * applies at once. A cancelled confirm leaves the draft as it was, so the
 * panel's Save cannot store a prompt skipping default nobody confirmed.
 */
export function GuardedChoiceSelect({
	ariaLabel,
	choices,
	disabled,
	onChange,
	sectionLabel,
	value,
}: {
	ariaLabel: string;
	choices: Choice[];
	disabled: boolean;
	onChange: (value: string) => void;
	/** What the setting is ("Approval", or the option's own name). */
	sectionLabel: string;
	value: string;
}) {
	const guard = useFullAccessSelectionGuard();
	return (
		<ChoiceSelect
			ariaLabel={ariaLabel}
			choices={choices}
			disabled={disabled}
			onChange={(next) => {
				const choice = choices.find((candidate) => candidate.id === next);
				if (!(guard && choice)) {
					onChange(next);
					return;
				}
				guard.request(
					{ id: choice.id, name: choice.name },
					() => onChange(next),
					sectionLabel
				);
			}}
			value={value}
		/>
	);
}
