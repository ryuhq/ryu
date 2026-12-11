import { expect, it } from "bun:test";
import { Button } from "@ryu/ui/components/button.tsx";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@ryu/ui/components/collapsible.tsx";
import { renderToStaticMarkup } from "react-dom/server";
import { z } from "zod";
import archivedControls from "./appearance-controls.fixture.json" with {
	type: "json",
};

const controls = z
	.object({
		buttons: z.array(
			z.object({
				variant: z.enum(["default", "ghost", "destructive"]),
				dense: z.boolean(),
				disabled: z.boolean(),
				markup: z.string(),
			})
		),
		collapsibles: z.array(z.object({ open: z.boolean(), markup: z.string() })),
	})
	.parse(archivedControls);
// The archived markup predates the squircle removal; retired corner-shape
// utilities are the only tokens the shared primitives dropped since, apart
// from the motion timing below.
const RETIRED_CORNER_UTILITY =
	/(?:^|:)corner-(?:[a-z]{1,2}-)?(?:squircle|round)$/;
// Motion timing the shared button changed after the archive: the press
// translate was removed (#967) and ghost hover snaps in, then fades out
// (b8e06839ce). Neither touches typography, padding, SVG size or disabled
// markup, which is what this comparison pins.
const MOTION_TIMING_SINCE_ARCHIVE = new Set([
	"active:not-aria-[haspopup]:translate-y-px",
	"active:duration-75",
	"duration-(--duration-fast)",
	"hover:duration-0",
]);

// The control scale the shared button moved to after the archive: 8px corners
// in place of the pill, and 28px buttons at the 13px detail size (written as a
// length so the variant's text colour survives class merging) in place of 12px.
// Padding, SVG size and disabled markup are compared unchanged.
const CONTROL_SCALE_SINCE_ARCHIVE: Readonly<Record<string, string>> = {
	"rounded-4xl": "rounded-lg",
	"text-xs": "text-(length:--text-detail) leading-(--text-detail--line-height)",
};

function withCurrentControlScale(markup: string) {
	return markup.replace(
		/class="([^"]*)"/g,
		(_attribute, classes: string) =>
			`class="${classes
				.split(" ")
				.map((value) => CONTROL_SCALE_SINCE_ARCHIVE[value] ?? value)
				.join(" ")}"`
	);
}

function normalizeUtilityOrder(markup: string) {
	return markup.replace(
		/class="([^"]*)"/g,
		(_attribute, classes: string) =>
			`class="${[...new Set(classes.split(" "))]
				.filter(
					(value) =>
						!(
							RETIRED_CORNER_UTILITY.test(value) ||
							MOTION_TIMING_SINCE_ARCHIVE.has(value)
						)
				)
				.sort()
				.join(" ")}"`
	);
}
it("preserves original preset action typography, padding, native SVG size and disabled markup", () => {
	for (const { variant, dense, disabled, markup } of controls.buttons) {
		const current = renderToStaticMarkup(
			<Button
				disabled={disabled}
				size={dense ? "dense" : "compact"}
				variant={variant}
			>
				<svg aria-hidden="true">
					<path d="M0 0" />
				</svg>
				Action
			</Button>
		);
		expect(normalizeUtilityOrder(current)).toBe(
			normalizeUtilityOrder(withCurrentControlScale(markup))
		);
	}
});
it("preserves native advanced-detail disclosure state and panel markup", () => {
	for (const { open, markup } of controls.collapsibles) {
		const current = renderToStaticMarkup(
			<Collapsible open={open}>
				<CollapsibleTrigger
					appearance="settings-detail"
					className="flex w-full items-center justify-between text-left"
				>
					Advanced detail
				</CollapsibleTrigger>
				<CollapsibleContent spacing="settings-detail">
					Details
				</CollapsibleContent>
			</Collapsible>
		);
		expect(normalizeUtilityOrder(current)).toBe(normalizeUtilityOrder(markup));
	}
});
