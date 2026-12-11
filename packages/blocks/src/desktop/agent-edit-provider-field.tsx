"use client";

import { Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button";
import { cn } from "@ryu/ui/lib/utils.ts";
import type { ReactNode } from "react";
import { FoundFirstList } from "./found-first-list.tsx";

/** The one state a provider row shows beside its name. */
export type AgentProviderRowState =
	| "ready"
	| "found"
	| "not-installed"
	| "blocked"
	| "unavailable"
	| "setting-up"
	| "failed";

/** One provider of the engine list. */
export interface AgentProviderRow {
	id: string;
	/** Brand logo node, resolved by the host. */
	logo?: ReactNode;
	name: string;
	/** Omit for a row with no state of its own (the custom command). */
	state?: AgentProviderRowState;
	/** Shown at once: ready to use, or found on this computer. Every other
	 *  row sits in the collapsed section, except the chosen one. */
	upFront?: boolean;
}

/** What the line under the list says about the chosen provider. */
export interface AgentProviderStatus {
	/** Offer the Set up or Retry button. False while the host cannot start
	 *  a setup (the bot is locked, or the permission is not known yet). */
	canSetUp?: boolean;
	/** Say what a setup does. The host sets it for the first setup a pick
	 *  starts in a session. */
	explain?: boolean;
	kind:
		| "ask-admin"
		| "blocked"
		| "checking"
		| "failed"
		| "found"
		| "not-installed"
		| "ready"
		| "setting-up"
		| "unavailable";
	name: string;
	/** Why a setup failed, in the node's own words. */
	reason?: string | null;
}

export interface AgentProviderFieldProps {
	disabled?: boolean;
	/** A click, or Enter or Space, on one row. The only way this list reports
	 *  a choice: it never calls this while rendering, on focus or on a change
	 *  of `value`. */
	onPick?: (id: string) => void;
	/** The Set up and Retry buttons under the list. */
	onSetUp?: () => void;
	rows: readonly AgentProviderRow[];
	status?: AgentProviderStatus | null;
	/** The chosen provider's id; its row is always visible. */
	value: string;
}

function stateWord(state: AgentProviderRowState, tl: LiteralMessage): string {
	switch (state) {
		case "ready":
			return tl("Ready");
		case "found":
			return tl("Found on this computer");
		case "not-installed":
			return tl("Not installed");
		case "blocked":
			return tl("Blocked by your organization");
		case "unavailable":
			return tl("Not available on this computer");
		case "setting-up":
			return tl("Setting up…");
		default:
			return tl("Could not set up");
	}
}

/** A blocked or unavailable provider cannot be chosen; its row says why. */
function cannotBeChosen(row: AgentProviderRow): boolean {
	return row.state === "blocked" || row.state === "unavailable";
}

function ProviderRowButton({
	disabled,
	onPick,
	row,
	selected,
}: {
	disabled: boolean;
	onPick?: (id: string) => void;
	row: AgentProviderRow;
	selected: boolean;
}) {
	const tl = useLiteralMessages();
	const inert = disabled || cannotBeChosen(row);
	return (
		<button
			aria-busy={row.state === "setting-up" ? true : undefined}
			// Not the `disabled` attribute: the row stays reachable by keyboard, so
			// its state word, which is the reason, is read out with its name.
			aria-disabled={inert ? true : undefined}
			aria-pressed={selected}
			className={cn(
				"flex min-h-9 w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm transition-colors duration-150 hover:duration-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
				selected ? "bg-accent" : "hover:bg-muted",
				inert && "cursor-not-allowed opacity-60 hover:bg-transparent"
			)}
			data-provider-id={row.id}
			data-state={row.state}
			onClick={() => {
				if (!inert) {
					onPick?.(row.id);
				}
			}}
			type="button"
		>
			<span
				className={cn(
					"flex size-4 shrink-0 items-center justify-center rounded-full border",
					selected
						? "border-primary bg-primary text-primary-foreground"
						: "border-border"
				)}
			>
				{selected ? (
					<HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={2} />
				) : null}
			</span>
			{row.logo ? (
				<span className="flex size-5 shrink-0 items-center justify-center">
					{row.logo}
				</span>
			) : null}
			<span className="min-w-0 flex-1 truncate font-medium" title={row.name}>
				{row.name}
			</span>
			{row.state ? (
				<span
					className="shrink-0 text-detail text-muted-foreground"
					data-slot="provider-state"
				>
					{stateWord(row.state, tl)}
				</span>
			) : null}
		</button>
	);
}

function ProviderStatusBody({
	disabled,
	onSetUp,
	status,
}: {
	disabled: boolean;
	onSetUp?: () => void;
	status: AgentProviderStatus;
}) {
	const tl = useLiteralMessages();
	const { kind, name } = status;
	if (kind === "setting-up" || kind === "ready" || kind === "checking") {
		let line = tl("Checking {name}…", { name });
		if (kind === "setting-up") {
			line = tl("Setting up {name}…", { name });
		} else if (kind === "ready") {
			line = tl("{name} is ready to use.", { name });
		}
		return (
			<>
				<p>{line}</p>
				{status.explain ? (
					<p data-slot="provider-explain">
						{tl(
							"Ryu downloads the {name} adapter and adds it to this computer.",
							{ name }
						)}
					</p>
				) : null}
			</>
		);
	}
	if (kind === "ask-admin") {
		return <p>{tl("Ask an admin to add {name}.", { name })}</p>;
	}
	if (kind === "failed") {
		return (
			<div className="flex flex-col items-start gap-1.5" role="alert">
				<p className="text-status-destructive">
					{tl("Could not set up {name}.", { name })}
				</p>
				{status.reason ? (
					<p className="break-words" data-slot="provider-reason" dir="auto">
						{status.reason}
					</p>
				) : null}
				{status.canSetUp ? (
					<Button
						disabled={disabled}
						onClick={onSetUp}
						size="sm"
						type="button"
						variant="outline"
					>
						Retry
					</Button>
				) : null}
			</div>
		);
	}
	const offerSetUp =
		(kind === "found" || kind === "not-installed") && status.canSetUp;
	return (
		<div className="flex flex-wrap items-center gap-2">
			<p>{stateWord(kind, tl)}</p>
			{offerSetUp ? (
				<Button
					disabled={disabled}
					onClick={onSetUp}
					size="sm"
					type="button"
					variant="outline"
				>
					{tl("Set up {name}", { name })}
				</Button>
			) : null}
		</div>
	);
}

/**
 * The engine choice of the bot editor: every provider of the node's catalog
 * as a row with one state word. The providers that are ready, or were found
 * on this computer, show at once; the rest sits in one collapsed section. The
 * line under the list says what the chosen provider needs.
 *
 * Presentational: it reports a pick and the two buttons, and decides nothing
 * about installing. A row that is blocked or not available reports no pick.
 */
export function AgentProviderField({
	disabled = false,
	onPick,
	onSetUp,
	rows,
	status,
	value,
}: AgentProviderFieldProps) {
	const tl = useLiteralMessages();
	// The chosen provider is always in view. A chosen row that belongs to the
	// section is pinned there: it stays where it is while the section is open,
	// so nothing shifts under the pointer of a person who just pressed it, and
	// it shows under the section line when the section is closed.
	const isChosen = (row: AgentProviderRow) => row.id === value;
	// "Nothing is ready and nothing was found": the custom command and a chosen
	// row that is neither do not count, so the section then starts open.
	const nothingFound = !rows.some(
		(row) => row.upFront === true && row.state !== undefined
	);
	return (
		<div className="flex min-w-0 flex-col gap-2" data-slot="provider-field">
			{rows.length === 0 ? (
				<p className="text-muted-foreground text-xs">
					No options installed yet.
				</p>
			) : (
				<FoundFirstList
					ariaLabel={tl("Chat model")}
					defaultOpen={nothingFound}
					isPinned={isChosen}
					others={rows.filter((row) => row.upFront !== true)}
					othersLabel={tl("Looking for another provider?")}
					renderRow={(row: AgentProviderRow) => (
						<ProviderRowButton
							disabled={disabled}
							onPick={onPick}
							row={row}
							selected={row.id === value}
						/>
					)}
					rowKey={(row: AgentProviderRow) => row.id}
					upFront={rows.filter((row) => row.upFront === true)}
				/>
			)}
			{/* Always in the tree, so a screen reader hears each change of it. */}
			<div
				aria-live="polite"
				className="flex min-h-5 flex-col gap-1 px-2 text-detail text-muted-foreground"
				data-provider-status={status?.kind}
				data-slot="provider-status"
			>
				{status ? (
					<ProviderStatusBody
						disabled={disabled}
						onSetUp={onSetUp}
						status={status}
					/>
				) : null}
			</div>
		</div>
	);
}
