import { RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { useCallback, useEffect, useState } from "react";
import { KnowledgeGraph } from "@/src/components/spaces/KnowledgeGraph.tsx";
import { useTabSelector } from "@/src/contexts/TabsContext.tsx";
import { useActiveNode } from "@/src/hooks/useActiveNode.ts";
import { toastActionError } from "@/src/lib/action-error.ts";
import {
	createPage as apiCreatePage,
	type DocGraph,
	fetchGlobalGraph,
	fetchSpaceGraph,
} from "@/src/lib/api/spaces.ts";
import { reportError } from "@/src/lib/crash.ts";

/**
 * The knowledge-graph view: a document-link graph for one Space, or globally
 * across every Space when `spaceId` is omitted. Clicking a node opens the page;
 * clicking a pending (not-yet-created) node creates it first.
 */
export default function KnowledgeGraphPage({ spaceId }: { spaceId?: string }) {
	const node = useActiveNode();
	const { url } = node;
	const token = node.token ?? null;
	const userJwt = node.userJwt ?? null;
	const openTab = useTabSelector((state) => state.openTab);
	const tl = useLiteralMessages();
	const [graph, setGraph] = useState<DocGraph | null>(null);
	const [loading, setLoading] = useState(true);

	const load = useCallback(async () => {
		setLoading(true);
		const target = { url, token, userJwt };
		try {
			const result = spaceId
				? await fetchSpaceGraph(target, spaceId)
				: await fetchGlobalGraph(target);
			setGraph(result);
		} catch (error) {
			// The empty graph keeps the view usable, but it reads as "no links",
			// so the failed read is reported instead of vanishing.
			reportError(error, { tags: { area: "knowledge-graph" } });
			setGraph({ nodes: [], edges: [] });
		} finally {
			setLoading(false);
		}
	}, [url, token, userJwt, spaceId]);

	useEffect(() => {
		// load catches its own failure; nothing reaches this handler.
		load().catch(() => undefined);
	}, [load]);

	const openNode = useCallback(
		(graphNode: DocGraph["nodes"][number]) => {
			if (graphNode.pending) {
				apiCreatePage(
					{ url, token, userJwt },
					graphNode.spaceId,
					graphNode.title
				)
					.then((id) => openTab(`/spaces/${graphNode.spaceId}/doc/${id}`))
					.catch((error: unknown) => {
						toastActionError(tl("Couldn't create the page"), error, tl);
					});
				return;
			}
			openTab(`/spaces/${graphNode.spaceId}/doc/${graphNode.id}`);
		},
		[url, token, userJwt, openTab, tl]
	);

	return (
		<div className="flex h-full flex-col overflow-hidden">
			<div className="flex shrink-0 items-center justify-between border-b px-4 py-2">
				<h1 className="font-medium text-sm">
					{spaceId ? "Space graph" : "Knowledge graph"}
				</h1>
				<Button onClick={() => load()} size="sm" variant="ghost">
					<HugeiconsIcon className="size-4" icon={RefreshIcon} />
					Refresh
				</Button>
			</div>
			<div className="min-h-0 flex-1">
				{loading || !graph ? (
					<div
						aria-label="Loading graph"
						className="size-full animate-skeleton bg-muted motion-reduce:animate-none"
						role="status"
					/>
				) : (
					<KnowledgeGraph graph={graph} onOpenNode={openNode} />
				)}
			</div>
		</div>
	);
}
