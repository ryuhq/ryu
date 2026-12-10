// apps/desktop/src/components/agents/AgentSubagentAccounts.tsx
//
// "Accounts for subagents": which accounts the subagents of this agent use.
// A conversation keeps one account, and its subagents used to run on that same
// account, so many of them used up one usage window together. With a spread,
// each subagent session gets an account of its own among the agent's accounts,
// or among the accounts of another pool. Core stores the choice beside the
// agent's pool and enforces it (`AgentAccountPoolPanel` saves it).
//
// Core can spread only the sessions it serves itself. A subagent that another
// program starts inside its own process uses that program's login, and the
// last sentence under the choice says so.
//
// Core tells a subagent's request from the agent's own by a session id that
// the agent's process sends, so another pool named for subagents is open to
// the agent itself too. A hint says so while such a pool is chosen.

import { useLiteralMessages } from "@ryu/i18n/react";
import { Label } from "@ryu/ui/components/label.tsx";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@ryu/ui/components/select.tsx";
import { useId } from "react";
import type {
	AccountPool,
	SubagentAccounts,
} from "@/src/lib/api/account-pools.ts";

/** Select values that are no pool id. Pool ids hold no control characters. */
const SAME = "\u0000same";
const SPREAD = "\u0000spread";

export function AgentSubagentAccounts({
	busy = false,
	disabled = false,
	onChange,
	ownAccounts,
	pools,
	value,
}: {
	busy?: boolean;
	disabled?: boolean;
	onChange: (next: SubagentAccounts) => void;
	/** Whether the agent has a pool or Auto, so accounts of its own to spread over. */
	ownAccounts: boolean;
	/** The pools the subagents could use instead: every pool but the agent's own. */
	pools: AccountPool[];
	value: SubagentAccounts;
}) {
	const tl = useLiteralMessages();
	const selectId = useId();
	const helpId = `${selectId}-help`;
	const named = pools.find(
		(pool) => value.mode === "pool" && pool.id === value.poolId
	);
	let selected = SAME;
	let shown = tl("Same account as the agent");
	if (named) {
		selected = named.id;
		shown = named.name;
	} else if (value.mode !== "same" && ownAccounts) {
		selected = SPREAD;
		shown = tl("Spread over the accounts of this agent");
	}
	const onValueChange = (next: string) => {
		if (next === selected) {
			return;
		}
		if (next === SAME) {
			onChange({ mode: "same" });
		} else if (next === SPREAD) {
			onChange({ mode: "spread" });
		} else if (pools.some((pool) => pool.id === next)) {
			onChange({ mode: "pool", poolId: next });
		}
	};
	return (
		<div className="space-y-1.5" data-subagent-accounts={selected}>
			<Label htmlFor={selectId}>Accounts for subagents</Label>
			<Select
				disabled={disabled || busy}
				onValueChange={onValueChange}
				value={selected}
			>
				<SelectTrigger aria-describedby={helpId} id={selectId}>
					<SelectValue>{shown}</SelectValue>
				</SelectTrigger>
				<SelectContent>
					<SelectItem value={SAME}>Same account as the agent</SelectItem>
					{ownAccounts ? (
						<SelectItem value={SPREAD}>
							Spread over the accounts of this agent
						</SelectItem>
					) : null}
					{pools.length > 0 ? (
						<SelectGroup>
							<SelectLabel>Spread over another pool</SelectLabel>
							{pools.map((pool) => (
								<SelectItem key={pool.id} value={pool.id}>
									{pool.name}
								</SelectItem>
							))}
						</SelectGroup>
					) : null}
				</SelectContent>
			</Select>
			<div className="space-y-1 text-detail text-muted-foreground" id={helpId}>
				<p>
					{selected === SAME
						? tl(
								"Every subagent runs on the account of the conversation that started it, so they reach its usage limit together."
							)
						: tl(
								"Each subagent gets an account of its own, the one with the fewest live sessions. When an account reaches its usage limit, only the subagents on it move to another account. This covers delegated agent runs on Claude and ChatGPT login accounts."
							)}
				</p>
				{named ? (
					<p data-subagent-pool-hint="">
						{tl(
							"Choosing another pool for subagents also lets this agent itself use the accounts of that pool."
						)}
					</p>
				) : null}
				{selected === SAME && !ownAccounts ? (
					<p>
						{tl(
							"To spread its subagents over the accounts of this agent, put the agent on Auto or on a pool first."
						)}
					</p>
				) : null}
				<p>
					{tl(
						"Subagents that an external program such as Claude Code or Codex starts inside its own process use the login of that program and cannot be spread."
					)}
				</p>
			</div>
		</div>
	);
}
