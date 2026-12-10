// apps/desktop/src/components/settings/DesktopRouteSettings-computers.tsx
//
// "Model traffic of your own computers" (Gateway settings → Network), the
// second half of DesktopRouteSettings. Each computer the user added to the
// node list gets one switch: when on, this computer carries that computer's
// model provider traffic over the user's Tailscale network, so the provider
// sees this computer's IP address and not the other computer's.
//
// Core enforces the limits (`apps/core/src/local_egress/scope.rs` and
// `private_link.rs`): the other computer is reached over the tailnet only, and
// only model provider addresses are carried. Which providers use the route is
// chosen on the other computer, per provider (ProviderDesktopRouteSetting).

import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { Switch } from "@ryu/ui/components/switch.tsx";
import type { ReactNode } from "react";
import {
	computerNodeId,
	type DesktopRouteLink,
	type OwnComputer,
} from "@/src/lib/api/local-egress.ts";
import {
	SettingsGroup,
	SettingsItem,
	SettingsSection,
} from "./shared/settings-items.tsx";

/** The short right-hand value of a chosen computer's row. */
export function computerLabel(
	link: DesktopRouteLink | undefined,
	tl: LiteralMessage
): string {
	switch (link?.state) {
		case "connected":
			return link.latencyMs === undefined
				? "Connected"
				: tl("Connected, {latency} ms", {
						latency: String(Math.round(link.latencyMs)),
					});
		case "offline":
			return "Not connected";
		case "disabled_by_admin":
			return "Off by admin";
		case "unauthorized":
			return "Token refused";
		default:
			return "Connecting…";
	}
}

/** Why a chosen computer is not carrying traffic, in plain sight. */
export function computerExplanation(
	link: DesktopRouteLink | undefined,
	tl: LiteralMessage
): ReactNode {
	switch (link?.state) {
		case "offline":
			// The connection error is runtime text: a node, so the settings
			// formatter never reads braces in it as placeholders.
			return (
				<span>
					{tl(
						"Not connected: {error}. Providers routed through this computer refuse requests there until it reconnects.",
						{ error: link.error }
					)}
				</span>
			);
		case "disabled_by_admin":
			return "Your team admin has turned off local traffic routing on that computer.";
		case "unauthorized":
			return "That computer refused the node token saved for it. Update the token in the node list.";
		default:
			return undefined;
	}
}

export function OwnComputerRoutes({
	chosenIds,
	computers,
	links,
	onToggle,
	savingId,
}: {
	chosenIds: readonly string[];
	computers: readonly OwnComputer[];
	links: readonly DesktopRouteLink[];
	onToggle: (computer: OwnComputer, on: boolean) => void;
	savingId: string | null;
}) {
	const tl = useLiteralMessages();
	const chosen = new Set(chosenIds);

	return (
		<SettingsSection
			caption="Send the model provider traffic of your other computers through this one over your Tailscale network, so the provider sees this computer's IP address. Only model provider addresses are carried. Ryu must stay open on this computer."
			title="Model traffic of your own computers"
		>
			<SettingsGroup>
				{computers.length === 0 ? (
					<SettingsItem
						description="Add another computer to your node list first. Both computers must be on your Tailscale network."
						title="No other computers yet"
					/>
				) : null}
				{computers.map((computer) => {
					const nodeId = computerNodeId(computer.url);
					const on = chosen.has(nodeId);
					const link = links.find((candidate) => candidate.nodeId === nodeId);
					return (
						<SettingsItem
							actions={
								<div className="flex items-center gap-3">
									{on ? (
										<span className="text-muted-foreground text-sm">
											{computerLabel(link, tl)}
										</span>
									) : null}
									<Switch
										aria-label={tl(
											"Route model traffic of {name} through this computer",
											{ name: computer.name }
										)}
										checked={on}
										disabled={savingId !== null}
										id={`local-egress-computer-${nodeId}`}
										onCheckedChange={(next) => onToggle(computer, next)}
									/>
								</div>
							}
							description={
								on ? computerExplanation(link, tl) : <span>{computer.url}</span>
							}
							key={nodeId}
							title={<span>{computer.name}</span>}
						/>
					);
				})}
			</SettingsGroup>
		</SettingsSection>
	);
}
