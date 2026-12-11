// apps/desktop/src/components/downloads/ComputerUpdates.tsx
//
// "Computers": the tray section that lists every computer this app is
// connected to with its installed version, the version it was offered and a
// state, under one "Update all computers" action. It sits above the artifact
// rows of `AvailableUpdates` in the download center.
//
// Purely presentational. The rows, the run and its rules come from
// `useFleetUpdates` (the caller owns the hook, because the tray's empty state
// and badge read the same result), so this file holds no update logic.
//
// Core words an apply outcome in the NODE's locale. The table words it again
// from the outcome's stable id, so every row reads in the viewer's locale.
//
// Renders nothing while no computer has anything to do, so it can be dropped
// in unconditionally.

import { LaptopIcon } from "@hugeicons/core-free-icons";
import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import {
	TrayRow,
	TraySectionLabel,
	TrayTextButton,
	trayMeta,
} from "@/src/components/shell/TrayPopover.tsx";
import type { FleetUpdates } from "@/src/hooks/useFleetUpdates.ts";
import {
	type FleetComputerView,
	OUTCOME_GATEWAY_LEFT_BEHIND,
} from "@/src/lib/fleet-update.ts";
import { versionArrow } from "@/src/lib/i18n/version-arrow.ts";

/** The state of one computer, in the viewer's locale. */
export function computerStateLabel(
	view: FleetComputerView,
	tl: LiteralMessage
): string {
	switch (view.state) {
		case "automatic":
			return tl("Updates itself automatically");
		case "check-failed":
			return tl("Couldn't check for updates");
		case "checking":
			return tl("Checking…");
		case "failed":
			return tl("Update failed");
		case "finish-there":
			return tl("Open Ryu on that computer to finish the update");
		case "no-asset":
			return tl("Cannot be updated from here");
		case "offline":
			return tl("Offline");
		case "restart-needed":
			return view.run?.outcome === OUTCOME_GATEWAY_LEFT_BEHIND
				? tl("Core is updated but the Gateway is not. Check that computer.")
				: tl("Restart Ryu on that computer to finish the update");
		case "up-to-date":
			return tl("Up to date");
		case "update-available":
			return tl("Update available");
		case "updated":
			return tl("Updated");
		case "updating":
			return tl("Updating…");
		case "waiting":
			return tl("Waiting");
		default:
			return "";
	}
}

/** "1.2.0 → 1.3.0" while an update is pending, else the installed version. */
function versionText(
	view: FleetComputerView,
	tl: LiteralMessage
): string | null {
	if (view.version && view.latest && view.state !== "updated") {
		return versionArrow(view.version, view.latest, tl);
	}
	if (view.state === "updated" && view.latest) {
		return `v${view.latest}`;
	}
	return view.version ? `v${view.version}` : null;
}

function ComputerRow({
	fleet,
	view,
}: {
	fleet: FleetUpdates;
	view: FleetComputerView;
}) {
	const tl = useLiteralMessages();
	const failed = view.state === "failed";
	const busy = view.state === "updating" || view.state === "waiting";
	const title = view.computer.local ? tl("This computer") : view.computer.name;
	return (
		<TrayRow
			actions={
				view.canUpdate ? (
					<Button
						// Several rows show the same word; the name tells them apart
						// (WCAG 4.1.2) and still starts with the visible text (2.5.3).
						aria-label={tl("Update {name}", { name: title })}
						disabled={fleet.running}
						onClick={() => {
							fleet.updateOne(view.computer.key).catch(() => undefined);
						}}
						size="xs"
					>
						{tl("Update")}
					</Button>
				) : undefined
			}
			busy={busy}
			icon={LaptopIcon}
			meta={trayMeta(
				computerStateLabel(view, tl),
				failed ? view.run?.error : null,
				versionText(view, tl)
			)}
			metaTone={failed ? "danger" : "default"}
			title={title}
		/>
	);
}

export function ComputerUpdates({ fleet }: { fleet: FleetUpdates }) {
	const tl = useLiteralMessages();
	if (!fleet.visible) {
		return null;
	}
	const showAction = fleet.running || fleet.updatable > 0;
	return (
		<>
			<TraySectionLabel
				count={fleet.computers.length}
				trailing={
					showAction ? (
						<TrayTextButton
							disabled={fleet.running}
							onClick={() => {
								fleet.updateAll().catch(() => undefined);
							}}
						>
							{fleet.running ? tl("Updating…") : tl("Update all computers")}
						</TrayTextButton>
					) : undefined
				}
			>
				{tl("Computers")}
			</TraySectionLabel>
			{fleet.computers.map((view) => (
				<ComputerRow fleet={fleet} key={view.computer.key} view={view} />
			))}
		</>
	);
}
