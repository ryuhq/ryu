"use client";

import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@ryu/ui/components/collapsible.tsx";
import { cn } from "@ryu/ui/lib/utils.ts";
import { type ReactNode, useState } from "react";

export interface FoundFirstListProps<Row> {
	/** Accessible name of the whole list. */
	ariaLabel: string;
	className?: string;
	/**
	 * Whether the other rows are open before the user touches the section.
	 * Default: open only when nothing is shown up front, so the list is never
	 * an empty space over one closed line.
	 */
	defaultOpen?: boolean;
	/**
	 * Rows of the section that stay in view when it is closed, such as the
	 * current choice. A pinned row keeps its place in the open section and
	 * shows right under the section line when the section is closed, so
	 * neither a pick nor a toggle moves anything under the pointer.
	 */
	isPinned?: (row: Row) => boolean;
	/** The rows behind the section: everything that was not found. */
	others: readonly Row[];
	/** Label of the section that holds the other rows, already translated. */
	othersLabel: string;
	renderRow: (row: Row) => ReactNode;
	rowKey: (row: Row) => string;
	/** The rows shown at once: what is ready to use, or was found. */
	upFront: readonly Row[];
}

/**
 * A list that leads with what was found and keeps the rest one click away.
 *
 * The rows a person can use at once sit up front. Every other row goes into
 * one section under them, closed by default and labelled with a plain question
 * and the number of rows in it. The section is a real disclosure (the shared
 * Collapsible: a button with `aria-expanded` and `aria-controls`), so it works
 * by keyboard and reads correctly in a screen reader.
 *
 * Presentational and generic: the caller decides which rows are up front,
 * which rows of the section stay in view when it is closed, and what a row
 * looks like. Whether the section is open is not stored anywhere;
 * until the user opens or closes it, it follows `defaultOpen`, so a list that
 * fills in after the first paint still opens or closes by the rule.
 */
export function FoundFirstList<Row>({
	ariaLabel,
	className,
	defaultOpen,
	isPinned,
	others,
	othersLabel,
	renderRow,
	rowKey,
	upFront,
}: FoundFirstListProps<Row>) {
	// The user's own choice for this mount; null until they toggle the section.
	const [toggled, setToggled] = useState<boolean | null>(null);
	const open = toggled ?? defaultOpen ?? upFront.length === 0;
	const pinned = !open && isPinned ? others.filter(isPinned) : [];
	return (
		<div
			aria-label={ariaLabel}
			className={cn("flex min-w-0 flex-col gap-1", className)}
			data-slot="found-first-list"
			role="group"
		>
			{upFront.length > 0 ? (
				<ul
					className="flex min-w-0 flex-col gap-0.5"
					data-slot="found-first-rows"
				>
					{upFront.map((row) => (
						<li className="min-w-0" key={rowKey(row)}>
							{renderRow(row)}
						</li>
					))}
				</ul>
			) : null}
			{others.length > 0 ? (
				<Collapsible onOpenChange={setToggled} open={open}>
					<CollapsibleTrigger
						appearance="settings-detail"
						className="flex w-full min-w-0 items-center text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						data-slot="found-first-others-trigger"
					>
						<span className="min-w-0 flex-1 truncate">{othersLabel}</span>
						<span
							className="shrink-0 tabular-nums"
							data-slot="found-first-others-count"
						>
							{others.length}
						</span>
						<HugeiconsIcon
							aria-hidden="true"
							className={cn(
								"size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
								open && "rotate-180"
							)}
							icon={ArrowDown01Icon}
						/>
					</CollapsibleTrigger>
					<CollapsibleContent>
						<ul
							className="flex min-w-0 flex-col gap-0.5"
							data-slot="found-first-others"
						>
							{others.map((row) => (
								<li className="min-w-0" key={rowKey(row)}>
									{renderRow(row)}
								</li>
							))}
						</ul>
					</CollapsibleContent>
				</Collapsible>
			) : null}
			{pinned.length > 0 ? (
				<ul
					className="flex min-w-0 flex-col gap-0.5"
					data-slot="found-first-pinned"
				>
					{pinned.map((row) => (
						<li className="min-w-0" key={rowKey(row)}>
							{renderRow(row)}
						</li>
					))}
				</ul>
			) : null}
		</div>
	);
}
