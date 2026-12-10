import { COMPUTE_SHARE_FLAG } from "@ryu/auth/lib/feature-flags";
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
	type ComputeShareMode,
	ComputeShareSurface,
} from "@/src/components/exchange/ComputeShareSurface.tsx";
import { useFeatureFlag } from "@/src/hooks/useFeatureFlag.ts";
import { COMPUTE_SHARE_ENABLED } from "@/src/lib/compute-share-availability.ts";

/**
 * The `/compute` and `/share` routes. Held behind the release gate in
 * `compute-share-availability.ts` and then the `ui.compute_share` rollout flag,
 * the same checks the sidebar and command palette use. A restored tab or deep
 * link that reaches a held-back route moves on to Chat instead of a dead page.
 */
export function ComputeSharePage({ mode }: { mode: ComputeShareMode }) {
	const flagEnabled = useFeatureFlag(COMPUTE_SHARE_FLAG);
	const enabled = flagEnabled && COMPUTE_SHARE_ENABLED;
	const navigate = useNavigate();
	useEffect(() => {
		if (!enabled) {
			navigate("/chat", { replace: true });
		}
	}, [enabled, navigate]);
	if (enabled) {
		return <ComputeShareSurface mode={mode} />;
	}
	return <div className="size-full" />;
}
