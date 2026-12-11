"use client";

import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { useDirection } from "@ryu/ui/components/direction.tsx";
import { cancelToastDismissal } from "@ryu/ui/lib/toast-press.ts";
import { cn } from "@ryu/ui/lib/utils.ts";
import type * as React from "react";
import { usePortalContainer } from "./portal-container.tsx";
import { resolveSheetSide, type SheetSide } from "./sheet-side.ts";

function Sheet({ onOpenChange, ...props }: SheetPrimitive.Root.Props) {
	return (
		<SheetPrimitive.Root
			data-slot="sheet"
			onOpenChange={(open, details) => {
				if (!cancelToastDismissal(open, details)) {
					onOpenChange?.(open, details);
				}
			}}
			{...props}
		/>
	);
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
	return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
	return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
	return (
		<SheetPrimitive.Portal
			container={usePortalContainer()}
			data-slot="sheet-portal"
			{...props}
		/>
	);
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
	return (
		<SheetPrimitive.Backdrop
			className={cn(
				"ryu-dialog-overlay fixed inset-0 z-50 rounded-[var(--ryu-window-radius,0px)] transition-opacity duration-(--duration-slow) ease-(--ease-enter) data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:duration-(--duration-fast) data-ending-style:ease-(--ease-exit)",
				className
			)}
			data-slot="sheet-overlay"
			{...props}
		/>
	);
}

/*
 * Floats as a card, like the Drawer: 8px off its own edge and the two edges
 * beside it on phones, 12px from md up, lifted by the home-indicator safe area,
 * with a full hairline and all four corners rounded.
 */
function SheetContent({
	className,
	children,
	side = "inline-end",
	showCloseButton = true,
	...props
}: SheetPrimitive.Popup.Props & {
	/** A window edge, or a reading-direction edge ("inline-end" by default). */
	side?: SheetSide;
	showCloseButton?: boolean;
}) {
	const direction = useDirection();
	return (
		<SheetPortal>
			<SheetOverlay />
			<SheetPrimitive.Popup
				className={cn(
					"fixed z-50 flex h-auto flex-col rounded-2xl border border-border bg-popover bg-clip-padding text-popover-foreground text-sm shadow-(--shadow-popover) transition duration-(--duration-slow) ease-(--ease-enter) data-[side=left]:data-ending-style:translate-x-[-2.5rem] data-[side=left]:data-starting-style:translate-x-[-2.5rem] data-[side=right]:data-ending-style:translate-x-[2.5rem] data-[side=right]:data-starting-style:translate-x-[2.5rem] data-[side=bottom]:data-ending-style:translate-y-[2.5rem] data-[side=bottom]:data-starting-style:translate-y-[2.5rem] data-[side=top]:data-ending-style:translate-y-[-2.5rem] data-[side=top]:data-starting-style:translate-y-[-2.5rem] data-[side=bottom]:inset-x-2 data-[side=top]:inset-x-2 data-[side=left]:top-2 data-[side=right]:top-2 data-[side=top]:top-2 data-[side=right]:right-2 data-[side=bottom]:bottom-[calc(0.5rem+env(safe-area-inset-bottom))] data-[side=left]:bottom-[calc(0.5rem+env(safe-area-inset-bottom))] data-[side=right]:bottom-[calc(0.5rem+env(safe-area-inset-bottom))] data-[side=left]:left-2 data-[side=left]:w-3/4 data-[side=right]:w-3/4 data-ending-style:opacity-0 data-starting-style:opacity-0 data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm md:data-[side=bottom]:inset-x-3 md:data-[side=top]:inset-x-3 md:data-[side=left]:top-3 md:data-[side=right]:top-3 md:data-[side=top]:top-3 md:data-[side=right]:right-3 md:data-[side=bottom]:bottom-[calc(0.75rem+env(safe-area-inset-bottom))] md:data-[side=left]:bottom-[calc(0.75rem+env(safe-area-inset-bottom))] md:data-[side=right]:bottom-[calc(0.75rem+env(safe-area-inset-bottom))] md:data-[side=left]:left-3",
					className
				)}
				data-side={resolveSheetSide(side, direction)}
				data-slot="sheet-content"
				{...props}
				dir={direction}
			>
				{children}
				{showCloseButton && (
					<SheetPrimitive.Close
						data-slot="sheet-close"
						render={
							<Button
								className="absolute end-4 top-4 bg-secondary"
								size="icon-sm"
								variant="ghost"
							/>
						}
					>
						<HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
						<span className="sr-only">Close</span>
					</SheetPrimitive.Close>
				)}
			</SheetPrimitive.Popup>
		</SheetPortal>
	);
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn("flex flex-col gap-1.5 p-4", className)}
			data-slot="sheet-header"
			{...props}
		/>
	);
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn("mt-auto flex flex-col gap-2 p-4", className)}
			data-slot="sheet-footer"
			{...props}
		/>
	);
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
	return (
		<SheetPrimitive.Title
			className={cn(
				"font-heading font-medium text-foreground text-xl",
				className
			)}
			data-slot="sheet-title"
			{...props}
		/>
	);
}

function SheetDescription({
	className,
	...props
}: SheetPrimitive.Description.Props) {
	return (
		<SheetPrimitive.Description
			className={cn("text-muted-foreground text-sm", className)}
			data-slot="sheet-description"
			{...props}
		/>
	);
}

export {
	Sheet,
	SheetClose,
	SheetContent,
	SheetDescription,
	SheetFooter,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
};
