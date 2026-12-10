import { useLiteralMessages } from "@ryu/i18n/react";
import { SidebarGroup } from "@ryu/ui/components/sidebar.tsx";
import {
	ToggleGroup,
	ToggleGroupItem,
} from "@ryu/ui/components/toggle-group.tsx";
import { useContext } from "react";
import { TabsContext } from "@/src/contexts/TabsContext.tsx";
import { useProductMode } from "@/src/lib/product-mode.ts";
import {
	offeredShellLevels,
	type ShellLevel,
} from "@/src/lib/settings-levels.ts";
import { useGatewayDialog } from "@/src/store/useGatewayDialog.ts";
import { useSettingsDialog } from "@/src/store/useSettingsDialog.ts";

/** The route of the list of bots (the Library, opened on its agents). */
export const BOT_LIST_PATH = "/agents";

interface SettingsLevelSwitchProps {
	/** The level of the dialog that shows the switch. */
	level: Exclude<ShellLevel, "bot">;
	/**
	 * Closes the dialog that shows the switch. Both settings dialogs are large
	 * modals, so the one in front closes before the other level opens and two
	 * focus traps never stack.
	 */
	onLeave: () => void;
}

/**
 * The switch "App, Computer, Bot" at the top of every settings sidebar. It
 * says which level a person is in and takes them to the other two in one
 * click: App settings, the settings of the computer the picker shows, and the
 * list of bots (each row there opens that bot's settings).
 */
export function SettingsLevelSwitch({
	level,
	onLeave,
}: SettingsLevelSwitchProps) {
	// The names are literal messages (packages/i18n/locales/<locale>.json), so
	// they need no key in the named packs. Without a language provider (some
	// hosts mount the Computer settings dialog alone) `tl` answers in English.
	const tl = useLiteralMessages();
	const names: Record<ShellLevel, string> = {
		app: tl("App"),
		bot: tl("Bot"),
		computer: tl("Computer"),
	};
	const tabsHost = useContext(TabsContext);
	const productMode = useProductMode();
	const openSettings = useSettingsDialog((s) => s.openSettings);
	const openGateway = useGatewayDialog((s) => s.openGateway);
	const levels = offeredShellLevels({
		canOpenBots: tabsHost !== null,
		canOpenComputer: productMode === "console",
		current: level,
	});
	// One level only (no Computer settings and no tab host on this surface):
	// a switch with a single choice says nothing, so it is not shown.
	if (levels.length < 2) {
		return null;
	}

	const handleSelect = (next: string | undefined) => {
		if (!next || next === level) {
			return;
		}
		if (next === "app") {
			onLeave();
			openSettings();
			return;
		}
		if (next === "computer") {
			onLeave();
			// A level opens on its first section in both interface levels, as
			// the link row this switch replaced did. Overview says whether the
			// computer runs, and every other section is one click below it.
			openGateway();
			return;
		}
		if (next === "bot" && tabsHost) {
			onLeave();
			tabsHost.openTab(BOT_LIST_PATH);
		}
	};

	return (
		<SidebarGroup spacing="compact">
			<ToggleGroup
				appearance="segmented"
				aria-label={tl("Settings")}
				className="w-full"
				data-settings-level-switch={level}
				onValueChange={(values: string[]) => handleSelect(values[0])}
				spacing={0}
				value={[level]}
				variant="default"
			>
				{levels.map((value) => (
					<ToggleGroupItem
						// Each choice is as wide as its word plus an equal share of the
						// room that is left. Three equal thirds cut the longest word
						// ("Computer") at the default width of the sidebar.
						className="min-w-0 flex-auto"
						density="segmented"
						key={value}
						value={value}
					>
						{names[value]}
					</ToggleGroupItem>
				))}
			</ToggleGroup>
		</SidebarGroup>
	);
}
