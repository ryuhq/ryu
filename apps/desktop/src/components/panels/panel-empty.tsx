// The one quiet empty state for dock panels (Sources, Subagents, Context, file
// viewers …): the `Empty` primitive centred in the panel, one muted line, no
// tile or frame. A title is optional for panels that name what is missing.

import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@ryu/ui/components/empty.tsx";
import { cn } from "@ryu/ui/lib/utils.ts";
import type { ReactNode } from "react";

export function PanelEmpty({
	children,
	className,
	title,
	tone = "muted",
}: {
	children?: ReactNode;
	className?: string;
	title?: ReactNode;
	/** `destructive` for a load error shown in place of the panel's content. */
	tone?: "destructive" | "muted";
}) {
	return (
		<Empty className={cn("h-full gap-0 rounded-none p-6", className)}>
			<EmptyHeader className="gap-1">
				{title ? (
					<EmptyTitle className="font-medium font-sans text-sm tracking-normal">
						{title}
					</EmptyTitle>
				) : null}
				{children ? (
					<EmptyDescription
						className={cn(
							"text-(length:--text-detail) text-pretty leading-(--text-detail--line-height)",
							tone === "destructive" && "text-status-destructive"
						)}
					>
						{children}
					</EmptyDescription>
				) : null}
			</EmptyHeader>
		</Empty>
	);
}
