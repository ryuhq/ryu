import { iconToUrl } from "@ryu/ui/components/icon.tsx";
import type { PluginCompanion } from "@/src/lib/api/plugins-contribution-surface-types.ts";

/**
 * The manifest glyph id an app companion paints with (Library > Apps card and
 * its `/plugin/<companion id>` tab), or `undefined` when the app declares none
 * (Core sends `icon: null`) or declares an id the shared `Icon` primitive
 * cannot resolve. `undefined` means "keep the generic Apps glyph", so neither
 * surface ever renders an empty square.
 */
export function companionIconId(
	companion: Pick<PluginCompanion, "icon"> | undefined
): string | undefined {
	const id = companion?.icon?.trim();
	return id && iconToUrl(id) ? id : undefined;
}
