// apps/desktop/src/components/agents/AgentTrustedFolders.tsx
//
// The body of the "Folders" section of the agent editor's Permissions tab: the
// folders trusted on the computer that runs this agent, READ ONLY.
//
// It reads the same list the Gateway dialog's "Trusted folders" card reads
// (`getTrustedWorkspaces`, the `trusted-workspaces` Core preference) and writes
// nothing. A folder is trusted from the "Trust folder" notice in a chat and
// removed in the Gateway dialog, which the button below opens. That dialog
// exists in the Console only (`useGatewayDialog` refuses to open it elsewhere),
// so outside the Console the button gives way to a sentence that says where to
// go. The list belongs to the computer and counts for every agent on it, so
// this is not a list of this agent's own folders, and the section's sentence
// says so.

import { Button } from "@ryu/ui/components/button.tsx";
import { useEffect, useState } from "react";
import {
	SettingsGroup,
	SettingsItem,
} from "@/src/components/settings/shared/settings-items.tsx";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import {
	getTrustedWorkspaces,
	subscribePreferenceChanges,
	TRUSTED_WORKSPACES_PREF_KEY,
} from "@/src/lib/api/preferences.ts";
import { useProductMode } from "@/src/lib/product-mode.ts";
import { useGatewayDialog } from "@/src/store/useGatewayDialog.ts";

type Loaded =
	| { folders: string[]; state: "ready" }
	| { state: "failed" }
	| { state: "loading" };

export function AgentTrustedFolders({ target }: { target: ApiTarget }) {
	const openGateway = useGatewayDialog((state) => state.openGateway);
	const inConsole = useProductMode() === "console";
	const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
	// Bumped when this window trusts or untrusts a folder, so the list is read
	// again and does not go on showing a folder that was just removed.
	const [revision, setRevision] = useState(0);

	useEffect(
		() =>
			subscribePreferenceChanges((key) => {
				if (key === TRUSTED_WORKSPACES_PREF_KEY) {
					setRevision((current) => current + 1);
				}
			}),
		[]
	);

	// `revision` is read so a change notice runs the read again.
	useEffect(() => {
		let cancelled = false;
		if (revision === 0) {
			setLoaded({ state: "loading" });
		}
		getTrustedWorkspaces(target)
			.then((folders) => {
				if (!cancelled) {
					setLoaded({ folders, state: "ready" });
				}
			})
			.catch(() => {
				if (!cancelled) {
					setLoaded({ state: "failed" });
				}
			});
		return () => {
			cancelled = true;
		};
	}, [target, revision]);

	return (
		<div className="flex flex-col gap-3" data-trusted-folders={loaded.state}>
			{loaded.state === "failed" ? (
				<p className="px-3.5 text-muted-foreground text-sm">
					Could not load the trusted folders.
				</p>
			) : null}
			{loaded.state === "ready" && loaded.folders.length === 0 ? (
				<p className="px-3.5 text-muted-foreground text-sm">
					No trusted folders yet.
				</p>
			) : null}
			{loaded.state === "ready" && loaded.folders.length > 0 ? (
				<SettingsGroup>
					{loaded.folders.map((folder) => (
						<SettingsItem
							key={folder}
							title={
								<span className="break-all font-mono text-sm">{folder}</span>
							}
						/>
					))}
				</SettingsGroup>
			) : null}
			{inConsole ? (
				<div className="px-3.5">
					<Button
						onClick={() => openGateway("guardrails")}
						size="sm"
						variant="outline"
					>
						Remove a trusted folder in Safety filters
					</Button>
				</div>
			) : (
				<p className="px-3.5 text-muted-foreground text-xs leading-snug">
					To remove a trusted folder, open the Console and go to Safety filters.
				</p>
			)}
		</div>
	);
}
