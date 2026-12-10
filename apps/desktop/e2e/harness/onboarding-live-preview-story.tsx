// Standalone browser story for the onboarding live preview: the split frame of
// `OnboardingShell` with the REAL `OnboardingLivePreview` pane beside a step.
//
//   ?step=agent   (default) a copy of the personalization step's fields. The
//                 real step loads the agent from a node, which a story has not
//                 got, so the fields are rebuilt here from the same parts and
//                 write the same draft into the same persona context.
//   ?step=theme   the REAL `ColorStep`; every pick recolors the preview.
//   ?preview=off  the agent step without the pane, which is the frame as it
//                 was before the preview existed (the "before" screenshot).
//   ?name=Mika    start with this name typed.
//   ?theme=dark   render in the dark theme.
//
// What only a browser can answer, and a screenshot job checks: the pane sits
// beside the step from 1024px, the step stands alone below that (the smallest
// window is 800 by 600), and nothing in the pane takes focus.

import {
	OnboardingActions,
	OnboardingCta,
	OnboardingShell,
} from "@ryu/blocks/desktop/onboarding-shell.tsx";
import type { GlyphValue } from "@ryu/ui/components/glyph.ts";
import { GlyphPicker } from "@ryu/ui/components/glyph-picker.tsx";
import { Input } from "@ryu/ui/components/input.tsx";
import { Logo as GhostOrb } from "@ryu/ui/components/logo.tsx";
import { ThemeProvider } from "next-themes";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ColorStep } from "../../src/components/onboarding/ColorStep.tsx";
import { OnboardingLivePreview } from "../../src/components/onboarding/OnboardingLivePreview.tsx";
import {
	RyuOnboardingPersonaProvider,
	useRyuOnboardingPersona,
} from "../../src/components/onboarding/RyuOnboardingPersona.tsx";
import "../../src/index.css";

const params = new URLSearchParams(window.location.search);
const step = params.get("step") === "theme" ? "theme" : "agent";
const withPreview = params.get("preview") !== "off";
const startName = params.get("name") ?? "Ryu";
const forcedTheme = params.get("theme") === "dark" ? "dark" : undefined;

function AgentStepCopy() {
	const { setDraft, setPersona } = useRyuOnboardingPersona();
	const [name, setName] = useState(startName);
	const [avatar, setAvatar] = useState<GlyphValue>(null);
	const [saved, setSaved] = useState(false);

	useEffect(() => {
		setDraft({ avatar, name });
	}, [avatar, name, setDraft]);

	return (
		<OnboardingShell
			avatar={
				<GlyphPicker
					allowed="agent"
					className="shrink-0"
					clearable={false}
					fallback={<GhostOrb size="64px" variant="outline" />}
					onChange={setAvatar}
					previewSize={64}
					title="Choose your agent avatar"
					value={avatar}
				/>
			}
			preview={withPreview ? <OnboardingLivePreview /> : undefined}
			subtitle="Your default agent. You can change its name and avatar later."
			title={
				<Input
					aria-label="Agent name"
					autoComplete="off"
					className="h-auto w-full text-center"
					data-testid="story-agent-name"
					maxLength={60}
					onChange={(event) => setName(event.target.value)}
					placeholder="Ryu"
					value={name}
					variant="title"
				/>
			}
		>
			<OnboardingActions className="justify-center">
				<OnboardingCta tone="secondary" type="button">
					Skip
				</OnboardingCta>
				<OnboardingCta
					data-testid="story-save"
					disabled={!name.trim()}
					onClick={() => {
						setPersona({ avatar, name: name.trim() });
						setSaved(true);
					}}
					type="button"
				>
					Save and continue
				</OnboardingCta>
			</OnboardingActions>
			{/* A machine-read marker for a spec, so it stays out of translation. */}
			<output
				className="sr-only"
				data-ryu-i18n="off"
				data-testid="story-status"
			>
				{saved ? "saved" : "editing"}
			</output>
		</OnboardingShell>
	);
}

function Story() {
	return (
		<main
			className="h-screen bg-background text-foreground"
			data-testid="onboarding-live-preview-story"
		>
			<RyuOnboardingPersonaProvider>
				{step === "theme" ? (
					<ColorStep onContinue={() => undefined} />
				) : (
					<AgentStepCopy />
				)}
			</RyuOnboardingPersonaProvider>
		</main>
	);
}

const root = document.getElementById("root");
if (root) {
	// next-themes 0.4 derives `resolvedTheme` from the stored theme and ignores
	// `forcedTheme`, so `?theme=dark` also seeds the default.
	createRoot(root).render(
		<ThemeProvider
			attribute="class"
			defaultTheme={forcedTheme ?? "light"}
			enableSystem={false}
			forcedTheme={forcedTheme}
		>
			<Story />
		</ThemeProvider>
	);
}
