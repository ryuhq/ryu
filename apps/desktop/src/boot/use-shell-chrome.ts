import { useEffect } from "react";
import { initBackgroundCustomization } from "../hooks/useBackgroundCustomization.ts";
import { initChromeShadows } from "../hooks/useChromeShadows.ts";
import { initInvertedBackgrounds } from "../hooks/useInvertedBackgrounds.ts";
import { initPointerCursor } from "../hooks/usePointerCursor.ts";
import {
	initAnimationsPreference,
	initTheme,
} from "../hooks/useThemePreset.ts";

/** Applies the persisted appearance preferences. The Windows/Linux caption
 *  buttons are a React component (window-caption-buttons.tsx), so there is no
 *  injected titlebar to keep in place any more. */
export function useShellChrome(): void {
	useEffect(() => {
		// `initDialogOverlayBlur()` is deliberately NOT here — it runs in main.tsx
		// module scope, because its default is off while the CSS base state is on,
		// so applying it one effect late would flash a blurred backdrop.
		initTheme();
		initAnimationsPreference();
		initPointerCursor();
		initChromeShadows();
		initInvertedBackgrounds();
		initBackgroundCustomization();
	}, []);
}
