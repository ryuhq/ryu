import {
	OnboardingActions,
	OnboardingCta,
} from "@ryu/blocks/desktop/onboarding-shell.tsx";
import { useLiteralMessages } from "@ryu/i18n/react";
import { RadioGroup, RadioGroupCard } from "@ryu/ui/components/radio-group.tsx";
import { useState } from "react";
import {
	ONBOARDING_SOURCES,
	type OnboardingSource,
} from "@/src/lib/api/onboarding-activation.ts";
import { ActivationStepShell } from "./ActivationStepShell.tsx";

const SOURCE_LABELS = {
	community: "A community or event",
	friend: "A friend or colleague",
	newsletter: "A newsletter",
	other: "Somewhere else",
	podcast: "A podcast",
	search: "Search",
	social: "Social media",
	work: "My workplace",
	youtube: "YouTube",
} satisfies Readonly<Record<OnboardingSource, string>>;

export function AcquisitionSourceStep({
	busy = false,
	error,
	onContinue,
	onSkip,
}: {
	busy?: boolean;
	error?: string | null;
	onContinue: (source: OnboardingSource) => void;
	onSkip: () => void;
}) {
	const tl = useLiteralMessages();
	const [source, setSource] = useState<OnboardingSource | null>(null);

	return (
		<ActivationStepShell
			subtitle="This helps us understand how people find Ryu."
			title="Where did you hear about us?"
		>
			<RadioGroup
				aria-label="Where did you hear about us?"
				className="grid-cols-1 sm:grid-cols-2"
				spacing="compact"
				onValueChange={(value) => {
					const selected = ONBOARDING_SOURCES.find(
						(source) => source === value
					);
					if (selected) {
						setSource(selected);
					}
				}}
				value={source ?? ""}
			>
				{ONBOARDING_SOURCES.map((value) => (
					<RadioGroupCard
						className="items-center p-3 pe-10"
						data-testid={`onboarding-source-${value}`}
						key={value}
						value={value}
					>
						<span className="text-sm">{tl(SOURCE_LABELS[value])}</span>
					</RadioGroupCard>
				))}
			</RadioGroup>
			{error ? (
				<p className="text-sm text-status-destructive" role="alert">
					{error}
				</p>
			) : null}
			<OnboardingActions className="justify-between">
				<OnboardingCta disabled={busy} onClick={onSkip} tone="secondary">
					Skip for now
				</OnboardingCta>
				<OnboardingCta
					disabled={busy || source === null}
					loading={busy}
					onClick={() => {
						if (source) {
							onContinue(source);
						}
					}}
				>
					Continue
				</OnboardingCta>
			</OnboardingActions>
		</ActivationStepShell>
	);
}
