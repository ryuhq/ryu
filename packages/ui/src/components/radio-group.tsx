"use client";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { cn } from "@ryu/ui/lib/utils.ts";

function RadioGroup<Value = RadioGroupPrimitive.Props["value"]>({
	className,
	spacing = "default",
	...props
}: RadioGroupPrimitive.Props<Value> & { spacing?: "default" | "compact" }) {
	return (
		<RadioGroupPrimitive
			className={cn(
				"grid w-full gap-3",
				spacing === "compact" && "gap-2",
				className
			)}
			data-slot="radio-group"
			{...props}
		/>
	);
}

function RadioGroupItem({ className, ...props }: RadioPrimitive.Root.Props) {
	return (
		<RadioPrimitive.Root
			className={cn(
				"group/radio-group-item peer relative flex aspect-square size-4 shrink-0 rounded-full border border-transparent bg-input/90 outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
				className
			)}
			data-slot="radio-group-item"
			{...props}
		>
			<RadioPrimitive.Indicator
				className="flex size-4 items-center justify-center"
				data-slot="radio-group-indicator"
			>
				<span className="absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary-foreground dark:size-2.5" />
			</RadioPrimitive.Indicator>
		</RadioPrimitive.Root>
	);
}

/**
 * A choice shown as one whole box: the box itself is the radio, so there is no
 * separate dot to aim for. The picked box takes a stronger fill and a tick in
 * its corner; nothing is outlined. Put the icon, title and description inside.
 */
function RadioGroupCard({
	children,
	className,
	...props
}: RadioPrimitive.Root.Props) {
	return (
		<RadioPrimitive.Root
			className={cn(
				"group/radio-card relative flex w-full cursor-pointer select-none items-start gap-3 rounded-xl bg-foreground/5 p-4 pe-10 text-start outline-none transition-colors duration-150 hover:bg-foreground/10 hover:duration-0 focus-visible:ring-3 focus-visible:ring-ring data-disabled:cursor-not-allowed data-disabled:opacity-50 data-checked:bg-primary/12 data-checked:hover:bg-primary/12",
				className
			)}
			data-slot="radio-group-card"
			render={<div />}
			{...props}
		>
			{children}
			<RadioPrimitive.Indicator
				className="absolute end-3 top-3 grid size-5 place-content-center rounded-full bg-primary text-primary-foreground [&>svg]:size-3.5"
				data-slot="radio-group-card-indicator"
			>
				<HugeiconsIcon icon={Tick02Icon} />
			</RadioPrimitive.Indicator>
		</RadioPrimitive.Root>
	);
}

export { RadioGroup, RadioGroupCard, RadioGroupItem };
