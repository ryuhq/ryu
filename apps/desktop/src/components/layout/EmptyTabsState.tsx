// Shown in the main content area whenever every tab is closed. Ryu is a place
// where you talk to your bots, so the home is quiet on purpose: no greeting and
// no message box in the middle of the page. A chat starts when you open a bot
// from the sidebar; its message box lives inside that chat. It mounts while
// Center has no route items (see Layout), even if a side region still hosts a
// route.

import { Logo as RyuLogo } from "@ryu/ui/components/logo.tsx";
import { LiveActivityDock } from "@/src/components/live/LiveActivityDock.tsx";

/** Shown when Center has no routes: a faint mark and one hint, nothing else. */
export function EmptyTabsState() {
	return (
		<div
			className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 pb-[6vh]"
			data-home-empty="true"
		>
			<div aria-hidden="true" className="text-foreground opacity-[0.14]">
				<RyuLogo size="56px" variant="outline" />
			</div>
			<p className="text-balance text-center text-muted-foreground/70 text-sm">
				Pick a bot to start a chat
			</p>

			{/* Live activities: compact pills for whatever is in progress
			    (agent runs, downloads, approvals, recording). Self-hides when
			    nothing is live. */}
			<div className="mt-6 w-full max-w-3xl">
				<LiveActivityDock />
			</div>
		</div>
	);
}
