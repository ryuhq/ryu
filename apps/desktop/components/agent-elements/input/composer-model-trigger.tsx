"use client";

import { CpuIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

/**
 * The composer's "provider and model" text control. It shares the composer's
 * one control height (28px, 8px radius) and reads at the 13px regular UI size,
 * beside the agent picker. In a narrow composer the container query in
 * `agent-ui.css` swaps the label for the CPU icon.
 */
export function ComposerModelTrigger({
	modelName,
	onClick,
}: {
	modelName: string;
	onClick?: () => void;
}) {
	return (
		<button
			aria-label="Choose provider and model"
			className="composer-model-trigger inline-flex h-7 min-w-0 max-w-44 shrink items-center justify-center gap-1.5 rounded-lg px-2 text-detail text-muted-foreground leading-5 outline-none transition-colors hover:bg-foreground/6 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring dark:hover:bg-foreground/8"
			onClick={onClick}
			title={modelName}
			type="button"
		>
			<HugeiconsIcon
				aria-hidden="true"
				className="composer-model-icon size-4 shrink-0"
				icon={CpuIcon}
			/>
			<span className="composer-model-name truncate">{modelName}</span>
		</button>
	);
}
