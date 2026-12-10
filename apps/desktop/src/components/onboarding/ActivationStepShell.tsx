import {
	OnboardingShell,
	type OnboardingShellLayout,
	type OnboardingShellWidth,
} from "@ryu/blocks/desktop/onboarding-shell.tsx";
import type { ReactNode } from "react";
import { RyuOnboardingAvatar } from "./RyuOnboardingPersona.tsx";

/**
 * The desktop onboarding step frame. Every desktop-only step renders through
 * it, so it shares the block steps' `OnboardingShell`: the persona mark, one
 * centered header and a single fade per step.
 */
export function ActivationStepShell({
	children,
	layout,
	preview,
	stepKey,
	subtitle,
	title,
	width = "form",
}: {
	children: ReactNode;
	layout?: OnboardingShellLayout;
	/** The live preview pane beside the step, on a wide window. */
	preview?: ReactNode;
	stepKey?: string;
	subtitle?: ReactNode;
	title: ReactNode;
	width?: OnboardingShellWidth;
}) {
	return (
		<OnboardingShell
			avatar={<RyuOnboardingAvatar size={48} />}
			layout={layout}
			preview={preview}
			stepKey={stepKey}
			subtitle={subtitle}
			title={title}
			width={width}
		>
			{children}
		</OnboardingShell>
	);
}
