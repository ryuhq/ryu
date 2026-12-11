import { describe, expect, test } from "bun:test";
import { GridIcon } from "@hugeicons/core-free-icons";
import { renderToStaticMarkup } from "react-dom/server";
import type { SidebarLibraryItem } from "@/src/components/library/SidebarLibrarySection.tsx";
import { companionIconId } from "@/src/contributions/companion-icon.ts";
import { withCompanionIcons } from "./companion-library-icons.tsx";

// Library > Apps builds every app row with the generic Apps glyph. Each app's
// own manifest icon (passed through by Core on the companions list) must
// replace it, and an app with no icon must keep the generic one.
function row(id: string): SidebarLibraryItem {
	return { icon: GridIcon, id, name: id, onOpen: () => {} };
}

describe("withCompanionIcons", () => {
	test("paints each app row with its own manifest glyph", () => {
		const [calendar, webhooks] = withCompanionIcons(
			[row("app__calendar-companion"), row("app__webhooks-companion")],
			[
				{ icon: "calendar-04", id: "app__calendar-companion" },
				{ icon: "webhook", id: "app__webhooks-companion" },
			]
		);

		const calendarMarkup = renderToStaticMarkup(<>{calendar?.iconNode}</>);
		const webhooksMarkup = renderToStaticMarkup(<>{webhooks?.iconNode}</>);
		expect(calendarMarkup).toContain("hugeicons/calendar-04.svg");
		expect(webhooksMarkup).toContain("hugeicons/webhook.svg");
		expect(calendarMarkup).not.toBe(webhooksMarkup);
	});

	test("keeps the generic glyph when the app declares no icon", () => {
		const items = [row("app__forms-companion"), row("app__sites-companion")];
		const [forms, sites] = withCompanionIcons(items, [
			{ icon: undefined, id: "app__forms-companion" },
			{ icon: "  ", id: "app__sites-companion" },
		]);

		expect(forms?.iconNode).toBeUndefined();
		expect(forms?.icon).toBe(GridIcon);
		expect(sites?.iconNode).toBeUndefined();
		expect(sites?.icon).toBe(GridIcon);
	});

	test("keeps the generic glyph for an icon id the Icon primitive cannot resolve", () => {
		expect(companionIconId({ icon: "not a glyph id" })).toBeUndefined();
		expect(companionIconId(undefined)).toBeUndefined();
		expect(companionIconId({ icon: "task-01" })).toBe("task-01");
	});

	test("leaves rows without a matching companion untouched", () => {
		const items = [row("app__unknown")];
		const [unknown] = withCompanionIcons(items, [
			{ icon: "task-01", id: "app__projects-companion" },
		]);

		expect(unknown).toBe(items[0]);
	});
});
