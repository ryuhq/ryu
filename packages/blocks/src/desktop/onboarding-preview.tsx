"use client";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Logo as RyuLogo } from "@ryu/ui/components/logo";
import { SidebarMenuButton, SidebarMenuItem } from "@ryu/ui/components/sidebar";
import { cn } from "@ryu/ui/lib/utils.ts";
import type { ReactNode } from "react";
import { DesktopShell } from "./shell.tsx";
import { Section } from "./shell-rows.tsx";

// The live preview shown beside an onboarding step: a small copy of the Ryu
// window that changes as the user answers. It is built on `DesktopShell`, the
// same sidebar primitives the app renders, so it follows the theme tokens and
// cannot drift into a picture of an older layout.
//
// The window is a picture of what is being set up, not a second interface:
// it is `inert` and hidden from assistive technology, so the keyboard never
// enters it and a screen reader does not read sample navigation. Everything it
// shows is also in the step's own fields.

/** Draws the agent's mark at `size` pixels. */
export type OnboardingPreviewAvatar = (size: number) => ReactNode;

const defaultAvatar: OnboardingPreviewAvatar = (size) => (
	<RyuLogo
		className="shrink-0"
		size={`${size}px`}
		tone="foreground"
		variant="outline"
	/>
);

export interface OnboardingWorkspacePreviewProps {
	/** The default agent's name, shown as typed. */
	agentName: string;
	className?: string;
	/** The node's own name in the selector pill; the sample name when unset. */
	nodeLabel?: string;
	/** The agent's avatar; the Ryu mark when unset. */
	renderAvatar?: OnboardingPreviewAvatar;
}

/** The sidebar of the preview: only what onboarding has set up so far. */
function PreviewSidebar({
	agentName,
	renderAvatar,
}: {
	agentName: string;
	renderAvatar: OnboardingPreviewAvatar;
}) {
	return (
		<Section label="Agents">
			<SidebarMenuItem>
				<SidebarMenuButton className="h-8" isActive>
					<span className="flex size-4 shrink-0 items-center justify-center">
						{renderAvatar(16)}
					</span>
					{/* The agent's name is user content: it is shown as typed. */}
					<span
						className="truncate"
						data-ryu-i18n="off"
						data-slot="onboarding-preview-agent"
					>
						{agentName}
					</span>
				</SidebarMenuButton>
			</SidebarMenuItem>
		</Section>
	);
}

/** The first chat with the agent, as the user meets it after onboarding. */
function PreviewChat({
	agentName,
	renderAvatar,
}: {
	agentName: string;
	renderAvatar: OnboardingPreviewAvatar;
}) {
	const tl = useLiteralMessages();
	return (
		<div className="flex h-full min-w-0 flex-col items-center justify-center gap-3 p-6 text-center">
			<div className="shrink-0">{renderAvatar(48)}</div>
			<p
				className="max-w-full truncate font-medium text-lg"
				data-ryu-i18n="off"
				data-slot="onboarding-preview-heading"
			>
				{agentName}
			</p>
			<p className="text-balance text-muted-foreground text-sm">
				What should we work on?
			</p>
			<div
				className="mt-2 w-full max-w-sm truncate rounded-2xl border border-border bg-card px-4 py-3 text-start text-muted-foreground text-sm"
				data-slot="onboarding-preview-composer"
			>
				{tl("Message {name}…", { name: agentName })}
			</div>
		</div>
	);
}

/**
 * A small, non-interactive copy of the Ryu window for the onboarding preview
 * pane. Pass it to `OnboardingShell` as `preview`.
 */
export function OnboardingWorkspacePreview({
	agentName,
	className,
	nodeLabel,
	renderAvatar = defaultAvatar,
}: OnboardingWorkspacePreviewProps) {
	return (
		// The caption names the figure (the native way), so no `aria-label`.
		<figure
			className={cn(
				"flex max-h-full w-full max-w-2xl flex-col gap-3",
				className
			)}
			data-slot="onboarding-preview"
		>
			<figcaption className="text-center text-muted-foreground text-xs">
				Preview
			</figcaption>
			<div
				aria-hidden="true"
				className="pointer-events-none h-112 min-h-0 w-full shrink select-none overflow-hidden rounded-2xl border border-border bg-background shadow-xl"
				data-slot="onboarding-preview-window"
				inert
			>
				<DesktopShell
					footer={null}
					nodeLabel={nodeLabel}
					sidebarContent={
						<PreviewSidebar agentName={agentName} renderAvatar={renderAvatar} />
					}
				>
					<PreviewChat agentName={agentName} renderAvatar={renderAvatar} />
				</DesktopShell>
			</div>
		</figure>
	);
}
