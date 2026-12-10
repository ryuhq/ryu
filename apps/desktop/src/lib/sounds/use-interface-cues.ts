// Interface sounds for the desktop shell, played by Cuelume
// (https://cuelume.dev): short taps, toggles and opens synthesized with Web
// Audio, no audio files. The shared @ryu/ui controls already carry
// `data-cuelume-*` attributes (the website plays them the same way); this binds
// them in the desktop app too.
//
// They follow the same Sounds switch and volume as the notification cues, so
// one setting silences everything. The notification cues (messages, runs,
// calls) keep their own engine in play-sound.ts.

import { useEffect } from "react";
import {
	readSoundPrefs,
	readSoundVolume,
	subscribeSoundPrefs,
} from "./sound-preferences.ts";

type Cuelume = typeof import("cuelume");

/** Apply the stored Sounds switch and volume to Cuelume. */
export function applyInterfaceCuePrefs(
	engine: Pick<Cuelume, "setEnabled" | "setVolume">
): void {
	engine.setEnabled(readSoundPrefs().enabled);
	engine.setVolume(readSoundVolume());
}

export function useInterfaceCues(): void {
	useEffect(() => {
		let active = true;
		let unsubscribe: (() => void) | undefined;
		import("cuelume")
			.then((engine) => {
				if (!active) {
					return;
				}
				applyInterfaceCuePrefs(engine);
				// Delegated listeners; bind() has no teardown and is safe to repeat.
				engine.bind();
				unsubscribe = subscribeSoundPrefs(() => applyInterfaceCuePrefs(engine));
			})
			.catch(() => {
				// Sounds are an enhancement; a failed load leaves the app silent.
			});
		return () => {
			active = false;
			unsubscribe?.();
		};
	}, []);
}
