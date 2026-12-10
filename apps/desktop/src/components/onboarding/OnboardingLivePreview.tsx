import { OnboardingWorkspacePreview } from "@ryu/blocks/desktop/onboarding-preview.tsx";
import { Logo as GhostOrb } from "@ryu/ui/components/logo.tsx";
import { AgentAvatar } from "../../lib/agent-logos.tsx";
import {
	previewPersona,
	useRyuOnboardingPersona,
} from "./RyuOnboardingPersona.tsx";

/**
 * The live preview pane of the desktop onboarding: the workspace as it stands
 * after the answers given so far. It reads the persona the flow already
 * carries, plus the open draft of the personalization step, so the agent's
 * name and avatar change in the preview while the user edits them. The theme
 * needs no wiring: the preview is real components, so it takes the colors,
 * mode and roundness the theme step applies to the whole window.
 */
export function OnboardingLivePreview() {
	const { avatar, draft, name } = useRyuOnboardingPersona();
	const shown = previewPersona({ avatar, name }, draft);
	return (
		<OnboardingWorkspacePreview
			agentName={shown.name}
			renderAvatar={(size) =>
				shown.avatar ? (
					<AgentAvatar
						className="shrink-0"
						engine="ryu"
						glyph={shown.avatar}
						presentation="portrait"
						size={`${size}px`}
					/>
				) : (
					<GhostOrb size={`${size}px`} variant="outline" />
				)
			}
		/>
	);
}
