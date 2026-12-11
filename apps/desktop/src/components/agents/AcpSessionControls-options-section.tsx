// apps/desktop/src/components/agents/AcpSessionControls-options-section.tsx
//
// The body of the "Access" section of the agent editor's Permissions tab: the
// agent's own permission mode and approval-like options. This is the only
// place the desktop offers them (the chat bar does not carry them).

import {
	APPROVAL_MODE_SECTION_KEY,
	configOptionSectionKey,
} from "@ryu/blocks/composer/composer-approval-sections.ts";
import {
	FullAccessSelectionProvider,
	useFullAccessSelectionGuard,
} from "@ryu/blocks/composer/full-access-warning.tsx";
import { useLiteralMessages } from "@ryu/i18n/react";
import { RangeSlider } from "@ryu/ui/components/motion/range-slider.tsx";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@ryu/ui/components/select.tsx";
import { SkeletonRows } from "@ryu/ui/components/skeleton.tsx";
import { cn } from "@ryu/ui/lib/utils.ts";
import type { ComposerSettingsSection } from "@/components/agent-elements/input/composer-settings-menu.tsx";
import { useComposerAcpSections } from "@/components/agent-elements/input/use-composer-acp-sections.ts";
import { useAgents } from "@/src/hooks/useAgents.ts";
import { useInterfaceLevel } from "@/src/hooks/useInterfaceLevel.ts";
import type { SimpleApprovalDefaults } from "@/src/lib/chat-routing.ts";
import { LEVEL_RAMP_CLASS, levelFillColor } from "@/src/lib/level-ramp.ts";
import { SettingsCard } from "../settings/shared/settings-items.tsx";

/** Engine-catalog fallback inputs. This surface shows no model at all (the
 *  model has its own field on the Behavior tab), so the fallback branch is fed
 *  an empty list. */
const NO_MODEL_OPTIONS: never[] = [];
const noopModelChange = () => {
	// The engine-catalog branch is not rendered here; see NO_MODEL_OPTIONS.
};

/**
 * One agent-advertised session control, rendered as a settings row.
 *
 * An ORDERED scale (reasoning effort: off → low → … → max) is a stepped slider
 * with the shared cool → hot fill ramp, exactly as the composer renders it
 * (`EffortSliderRow`), same control, same colours, whether you meet it in the
 * chat bar or here. `LEVEL_RAMP_CLASS` on the wrapper is what makes the top of
 * that ramp resolve; without it the fill silently disappears. Everything else is
 * an unordered set and gets a select.
 */
export function AcpOptionRow({
	section,
}: {
	section: ComposerSettingsSection;
}) {
	const selectionGuard = useFullAccessSelectionGuard();
	const activeIndex = Math.max(
		0,
		section.items.findIndex((it) => it.id === section.value)
	);
	const active = section.items[activeIndex];

	if (section.variant === "slider") {
		return (
			<div className={cn("flex flex-col gap-1.5", LEVEL_RAMP_CLASS)}>
				<div className="flex items-center justify-between gap-2">
					<span className="font-medium text-sm">{section.label}</span>
					<span className="max-w-[160px] truncate text-muted-foreground text-xs">
						{active?.name}
					</span>
				</div>
				<RangeSlider
					aria-label={section.ariaLabel}
					className="h-8"
					fillColor={levelFillColor(activeIndex, section.items.length)}
					formatValueText={(v) =>
						section.items[Math.round(v)]?.name ?? String(v)
					}
					max={section.items.length - 1}
					min={0}
					onValueChange={(next) => {
						const picked = section.items[Math.round(next)];
						if (picked && picked.id !== section.value) {
							section.onChange(picked.id);
						}
					}}
					step={1}
					value={activeIndex}
				/>
				<div className="flex items-center justify-between gap-1">
					{section.items.map((item, i) => (
						<span
							className={cn(
								"flex-1 truncate text-xs leading-none",
								i === 0 && "text-start",
								i === section.items.length - 1 && "text-end",
								i > 0 && i < section.items.length - 1 && "text-center",
								i === activeIndex
									? "text-foreground"
									: "text-muted-foreground/70"
							)}
							key={item.id}
						>
							{item.name}
						</span>
					))}
				</div>
			</div>
		);
	}

	return (
		<div className="flex items-center justify-between gap-3">
			<div className="flex min-w-0 flex-col gap-0.5">
				<span className="font-medium text-sm">{section.label}</span>
				{active?.description ? (
					<span className="text-muted-foreground text-xs">
						{active.description}
					</span>
				) : null}
			</div>
			<Select
				// The closed trigger shows the advertised name, not the option id.
				items={section.items.map((item) => ({
					value: item.id,
					label: item.name,
				}))}
				onValueChange={(next) => {
					if (next) {
						const item = section.items.find(
							(candidate) => candidate.id === next
						);
						selectionGuard?.request(
							item ?? { id: next, name: next },
							() => section.onChange(next),
							section.label
						);
					}
				}}
				value={section.value ?? ""}
			>
				<SelectTrigger className="w-56 shrink-0">
					<SelectValue placeholder="Default" />
				</SelectTrigger>
				<SelectContent>
					{section.items.map((item) => (
						<SelectItem key={item.id} value={item.id}>
							{item.name}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	);
}

/** A sentence under the rows. */
function AccessNote({ children }: { children: string }) {
	return (
		<p className="px-3.5 text-muted-foreground text-xs leading-snug">
			{children}
		</p>
	);
}

/**
 * The value a Ryu Work chat sends for one access section, or undefined when it
 * sends none and the agent's own default applies. Ryu Work never sends the
 * stored pick: it sends the safe default matched by name from what the agent
 * advertises (`selectSimpleApprovalValue`, through `simpleApprovalDefaults`).
 */
export function ryuWorkAccessValue(
	section: ComposerSettingsSection,
	defaults: SimpleApprovalDefaults
): string | undefined {
	if (section.key === APPROVAL_MODE_SECTION_KEY) {
		return defaults.mode ?? undefined;
	}
	const configId = Object.keys(defaults.config).find(
		(id) => configOptionSectionKey(id) === section.key
	);
	return configId === undefined ? undefined : defaults.config[configId];
}

/** One access section at Ryu Work: what a chat sends, with nothing to pick. */
function RyuWorkAccessRow({
	defaults,
	section,
}: {
	defaults: SimpleApprovalDefaults;
	section: ComposerSettingsSection;
}) {
	const tl = useLiteralMessages();
	const sent = ryuWorkAccessValue(section, defaults);
	const item = section.items.find((candidate) => candidate.id === sent);
	return (
		<div
			className="flex items-center justify-between gap-3"
			data-access-sent={sent ?? ""}
		>
			<span className="font-medium text-sm">{section.label}</span>
			<span className="text-end text-muted-foreground text-sm">
				{item ? item.name : tl("The agent's own default")}
			</span>
		</div>
	);
}

/**
 * The agent's access choice: its permission mode and approval-like options,
 * whatever it advertises, as settings rows.
 *
 * These are the access half of the sections the chat bar's hook builds
 * (`useComposerAcpSections`, keyed by agent and not by a live chat session),
 * writing through the same per-agent store (`src/lib/acp-selections.ts`). So a
 * pick made here is the pick every chat with this agent sends from its next
 * message on, at Code level, exactly as a pick in the chat bar was before the
 * control moved here. The value is saved on this device and is not part of the
 * agent record, so a locked agent can still be given a pick, as in the chat bar.
 *
 * At Ryu Work a chat does not send the stored pick. It sends the safe default
 * matched by name from what the agent advertises. A picker here would be a
 * control with no effect, so the rows show what is sent and offer nothing to
 * pick.
 */
export function AgentAccessSection({ agentId }: { agentId: string }) {
	const tl = useLiteralMessages();
	const { agents } = useAgents();
	const agentName = agents.find((agent) => agent.id === agentId)?.name;
	const ryuWork = useInterfaceLevel() === "simple";
	const { approvalSections, modelSection, simpleApprovalDefaults } =
		useComposerAcpSections({
			agentId,
			agents,
			engineModel: null,
			modelOptions: NO_MODEL_OPTIONS,
			onEngineModelChange: noopModelChange,
			preferSimpleApprovalDefaults: ryuWork,
		});

	const sections = approvalSections.filter(
		(section) => section.items.length > 0
	);
	if (modelSection.loading && sections.length === 0) {
		return (
			<SettingsCard>
				<SkeletonRows label="Detecting…" rows={2} />
			</SettingsCard>
		);
	}
	// A local agent advertises no session config at all. Ryu's own engine
	// advertises its thinking levels as modes and no permission mode, so the
	// built in agent has no access choice either (the chat bar never showed it
	// an Approval section).
	if (sections.length === 0) {
		return (
			<AccessNote>
				{tl(
					"This agent offers no access modes to choose from. The safety profile and folder trust below still apply."
				)}
			</AccessNote>
		);
	}
	if (ryuWork) {
		return (
			<div className="flex flex-col gap-2" data-access-level="ryu-work">
				<SettingsCard className="flex flex-col gap-4">
					{sections.map((section) => (
						<RyuWorkAccessRow
							defaults={simpleApprovalDefaults}
							key={section.key}
							section={section}
						/>
					))}
				</SettingsCard>
				<AccessNote>
					{tl(
						"In Ryu Work, chats with this agent use its safe default and not a pick made here. To choose the access yourself, switch the interface to Code."
					)}
				</AccessNote>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-2" data-access-level="code">
			<FullAccessSelectionProvider agentName={agentName}>
				<SettingsCard className="flex flex-col gap-4">
					{sections.map((section) => (
						<AcpOptionRow key={section.key} section={section} />
					))}
				</SettingsCard>
			</FullAccessSelectionProvider>
			<AccessNote>
				{tl(
					"This choice is saved on this device for this agent. Chats with this agent use it from their next message."
				)}
			</AccessNote>
		</div>
	);
}
