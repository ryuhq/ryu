// apps/desktop/src/components/chat/ContextBreakdownHost.tsx
//
// Gives the composer's context card what fills the window by kind (chat,
// files, tools…). The card lives in `@ryu/blocks` and cannot call Core; this
// loads Core's per-category attribution for the open conversation the first
// time the card asks for it, then keeps it fresh after each turn.
//
// The Context panel (`panels/ContextPanel.tsx`) reads the same endpoint for
// its full list, so the card and the panel agree.

import type { ContextBreakdownData } from "@ryu/blocks/desktop/agent-elements/context-breakdown.tsx";
import {
	ContextBreakdownHostContext,
	type ContextBreakdownHost as ContextBreakdownHostValue,
} from "@ryu/blocks/desktop/agent-elements/context-breakdown-host-context.tsx";
import type { ContextUsage } from "@ryu/blocks/desktop/agent-elements/context-usage.tsx";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import { getContextBreakdown } from "@/src/lib/api/context-breakdown.ts";

interface ContextBreakdownHostProps {
	children: ReactNode;
	/** The open conversation; `null` before it exists. */
	conversationId: string | null;
	target: ApiTarget;
	/** The usage the composer's ring shows; a new count means a turn ended. */
	usage?: ContextUsage | null;
}

interface Loaded {
	conversationId: string;
	data: ContextBreakdownData | null;
}

export function ContextBreakdownHost({
	children,
	conversationId,
	target,
	usage,
}: ContextBreakdownHostProps) {
	// Nothing is fetched until a card asks: most chats never open theirs.
	const [wanted, setWanted] = useState(false);
	const [loaded, setLoaded] = useState<Loaded | null>(null);
	// Refetch key: the reported count changes exactly when a turn completes,
	// which is also when Core records a new breakdown.
	const used = usage?.used ?? 0;

	useEffect(() => {
		if (!(wanted && conversationId)) {
			return;
		}
		let cancelled = false;
		getContextBreakdown(target, conversationId).then((data) => {
			if (!cancelled) {
				setLoaded({ conversationId, data });
			}
		});
		return () => {
			cancelled = true;
		};
	}, [wanted, conversationId, target, used]);

	const request = useCallback(() => setWanted(true), []);
	// Another conversation's breakdown is never shown, even for a frame.
	const breakdown =
		loaded && loaded.conversationId === conversationId ? loaded.data : null;
	const value = useMemo<ContextBreakdownHostValue>(
		() => ({ breakdown, request }),
		[breakdown, request]
	);
	return (
		<ContextBreakdownHostContext.Provider value={value}>
			{children}
		</ContextBreakdownHostContext.Provider>
	);
}
