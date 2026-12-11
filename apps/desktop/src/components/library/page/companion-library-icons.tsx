import { Icon } from "@ryu/ui/components/icon.tsx";
import type { SidebarLibraryItem } from "@/src/components/library/SidebarLibrarySection.tsx";
import { companionIconId } from "@/src/contributions/companion-icon.ts";
import type { PluginCompanion } from "@/src/lib/api/plugins-contribution-surface-types.ts";

/**
 * Give each Library > Apps row its app's own manifest glyph. Rows are matched
 * to companions by id; a row whose app declares no usable icon is returned
 * unchanged, so it keeps the generic glyph it was built with.
 */
export function withCompanionIcons(
	items: SidebarLibraryItem[],
	companions: Pick<PluginCompanion, "icon" | "id">[]
): SidebarLibraryItem[] {
	const iconById = new Map<string, string>();
	for (const companion of companions) {
		const id = companionIconId(companion);
		if (id) {
			iconById.set(companion.id, id);
		}
	}
	if (iconById.size === 0) {
		return items;
	}
	return items.map((item) => {
		const icon = iconById.get(item.id);
		return icon && !item.iconNode
			? {
					...item,
					iconNode: (
						<Icon
							className="size-4 shrink-0 opacity-70"
							icon={icon}
							size={16}
						/>
					),
				}
			: item;
	});
}
