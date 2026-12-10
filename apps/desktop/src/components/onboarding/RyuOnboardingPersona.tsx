import type { GlyphValue } from "@ryu/ui/components/glyph.ts";
import { Logo as GhostOrb } from "@ryu/ui/components/logo.tsx";
import { createContext, type ReactNode, useContext, useState } from "react";
import { AgentAvatar } from "../../lib/agent-logos.tsx";

export interface OnboardingPersona {
	avatar: GlyphValue;
	name: string;
}

interface OnboardingPersonaContextValue extends OnboardingPersona {
	/**
	 * The name and avatar being edited on the personalization step, before they
	 * are saved. The live preview shows it; everything else keeps the saved
	 * persona. `null` when no edit is open.
	 */
	draft: OnboardingPersona | null;
	setDraft: (draft: OnboardingPersona | null) => void;
	setPersona: (persona: OnboardingPersona) => void;
}

const defaultPersona: OnboardingPersonaContextValue = {
	avatar: null,
	draft: null,
	name: "Ryu",
	setDraft: () => undefined,
	setPersona: () => undefined,
};

const OnboardingPersonaContext =
	createContext<OnboardingPersonaContextValue>(defaultPersona);

export function RyuOnboardingPersonaProvider({
	children,
}: {
	children: ReactNode;
}) {
	const [persona, setPersona] = useState<OnboardingPersona>({
		avatar: null,
		name: "Ryu",
	});
	const [draft, setDraft] = useState<OnboardingPersona | null>(null);

	return (
		<OnboardingPersonaContext.Provider
			value={{ ...persona, draft, setDraft, setPersona }}
		>
			{children}
		</OnboardingPersonaContext.Provider>
	);
}

export function useRyuOnboardingPersona(): OnboardingPersonaContextValue {
	return useContext(OnboardingPersonaContext);
}

/**
 * The persona the live preview shows: the open draft while the user edits it,
 * the saved persona otherwise. A draft whose name is blank keeps the saved
 * name, so the preview never shows an agent without a name.
 */
export function previewPersona(
	saved: OnboardingPersona,
	draft: OnboardingPersona | null
): OnboardingPersona {
	if (!draft) {
		return saved;
	}
	return { avatar: draft.avatar, name: draft.name.trim() || saved.name };
}

export function RyuOnboardingAvatar({ size = 50 }: { size?: number }) {
	const { avatar } = useRyuOnboardingPersona();
	if (!avatar) {
		return <GhostOrb size={`${size}px`} variant="outline" />;
	}
	return (
		<AgentAvatar
			className="shrink-0"
			engine="ryu"
			glyph={avatar}
			presentation="portrait"
			size={`${size}px`}
		/>
	);
}
