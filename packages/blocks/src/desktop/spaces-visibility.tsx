"use client";

import {
	UserMultiple02Icon,
	ViewOffSlashIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { RadioGroup, RadioGroupCard } from "@ryu/ui/components/radio-group";
import { z } from "zod";

const spaceVisibilitySchema = z.enum(["org", "private"]);

/** The user-facing sharing choices for a Space and its inherited pages. */
export type SpaceVisibility = "org" | "private";

const SPACE_VISIBILITY_OPTIONS: readonly {
	blurb: string;
	icon: typeof ViewOffSlashIcon;
	label: string;
	value: SpaceVisibility;
}[] = [
	{
		value: "private",
		label: "Private",
		blurb: "Only you can see this space and its pages.",
		icon: ViewOffSlashIcon,
	},
	{
		value: "org",
		label: "Team",
		blurb: "Everyone on this shared node can see this space and its pages.",
		icon: UserMultiple02Icon,
	},
];

/** Shared visibility choice used by the create dialog and future Space settings. */
export function SpaceVisibilityChoice({
	disabled,
	idPrefix,
	onVisibilityChange,
	visibility,
}: {
	disabled?: boolean;
	idPrefix: string;
	onVisibilityChange: (visibility: SpaceVisibility) => void;
	visibility: SpaceVisibility;
}) {
	const tl = useLiteralMessages();
	return (
		<RadioGroup
			aria-label="Space visibility"
			disabled={disabled}
			onValueChange={(next) => {
				const parsed = spaceVisibilitySchema.safeParse(next);
				if (parsed.success) {
					onVisibilityChange(parsed.data);
				}
			}}
			value={visibility}
		>
			{SPACE_VISIBILITY_OPTIONS.map((option) => (
				<RadioGroupCard
					className="gap-2.5 p-3 pe-10"
					id={`${idPrefix}-${option.value}`}
					key={option.value}
					value={option.value}
				>
					<HugeiconsIcon
						className="mt-0.5 size-4 shrink-0 text-muted-foreground group-data-checked/radio-card:text-foreground"
						icon={option.icon}
					/>
					<span className="flex flex-col gap-0.5">
						<span className="font-medium text-sm">{tl(option.label)}</span>
						<span className="text-muted-foreground text-xs">
							{tl(option.blurb)}
						</span>
					</span>
				</RadioGroupCard>
			))}
		</RadioGroup>
	);
}
