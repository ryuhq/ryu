// Delivers privacy choices the web build kept in the browser (see
// `browser-privacy-choices.ts`) to the active node once it answers.
//
// Each time the active node comes online the pending choices are written to it
// once. A node that refuses them (for example a Core that is not this user's)
// is not retried until it goes offline and back or another node becomes
// active, so a refusing node is never hammered.

import {
	hasPendingPrivacyChoices,
	isWebSurface,
	syncPendingPrivacyChoices,
} from "@/src/lib/browser-privacy-choices.ts";
import { useNodeStore } from "@/src/store/useNodeStore.ts";

type NodeStoreState = ReturnType<typeof useNodeStore.getState>;

/** Start syncing pending browser privacy choices. Returns the stop function. */
export function startPendingPrivacySync(
	store: Pick<typeof useNodeStore, "getState" | "subscribe"> = useNodeStore,
	sync: typeof syncPendingPrivacyChoices = syncPendingPrivacyChoices
): () => void {
	if (!isWebSurface()) {
		return () => undefined;
	}
	let attemptedUrl: string | null = null;
	let inFlight = false;
	const attempt = (state: NodeStoreState) => {
		if (state.activeNodeOnline !== true) {
			attemptedUrl = null;
			return;
		}
		const node = state.getActiveNode();
		if (inFlight || node.url === attemptedUrl) {
			return;
		}
		if (!hasPendingPrivacyChoices()) {
			return;
		}
		attemptedUrl = node.url;
		inFlight = true;
		sync({
			url: node.url,
			token: node.token ?? null,
			userJwt: node.userJwt ?? null,
		})
			.catch(() => undefined)
			.finally(() => {
				inFlight = false;
			});
	};
	const unsubscribe = store.subscribe((state) => attempt(state));
	attempt(store.getState());
	return unsubscribe;
}
