// Finding and flashing the DOM row of an indexed agent setting.
//
// Split from `agent-settings-search.ts` (the index and the ranking), which
// re-exports both functions so callers keep one import path.

import type { AgentSettingsEntry } from "./agent-settings-search.ts";

/** Normalized text of a node, for comparing against an indexed label. */
function textOf(el: Element): string {
	return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Find the DOM node for an entry inside `root`, or null.
 *
 * Same order as the desktop dialogs' reveal: an explicit `data-setting-id` wins,
 * a row title is the normal case, and the section header is the last resort so a
 * hit still lands in the right group when its row is behind a disclosure.
 */
export function findAgentSettingElement(
	entry: AgentSettingsEntry,
	root: ParentNode
): HTMLElement | null {
	const byId = root.querySelector<HTMLElement>(
		`[data-setting-id="${CSS.escape(entry.id)}"]`
	);
	if (byId) {
		return byId;
	}
	const label = entry.label.replace(/\s+/g, " ").trim();
	for (const title of root.querySelectorAll<HTMLElement>(
		'[data-slot="item-title"]'
	)) {
		if (textOf(title) === label) {
			return title.closest<HTMLElement>('[data-slot="item"]') ?? title;
		}
	}
	for (const heading of root.querySelectorAll<HTMLElement>("h3")) {
		if (
			textOf(heading) === label ||
			(entry.group && textOf(heading) === entry.group)
		) {
			return heading;
		}
	}
	return null;
}

/** How long to keep looking for a row that has not mounted yet. */
const REVEAL_TIMEOUT_MS = 2000;

/**
 * Poll for the entry's element until it exists or the deadline passes, then
 * scroll to and pulse it. Returns a cancel function.
 *
 * The poll exists because selecting a hit switches TABS first: the row is a
 * commit (or, for a panel that fetches, several hundred ms) away from being in
 * the DOM when the click handler runs.
 */
export function revealAgentSetting(
	entry: AgentSettingsEntry,
	root: ParentNode,
	now: () => number = () => performance.now()
): () => void {
	const deadline = now() + REVEAL_TIMEOUT_MS;
	let frame = 0;
	let cancelled = false;
	const tick = () => {
		if (cancelled) {
			return;
		}
		const el = findAgentSettingElement(entry, root);
		if (el) {
			el.scrollIntoView({ behavior: "smooth", block: "center" });
			// `currentColor`-derived ring so it reads in both themes, via the Web
			// Animations API so a CSS purge cannot drop it and an unmount mid-pulse
			// needs no cleanup.
			el.animate?.(
				[
					{
						boxShadow:
							"0 0 0 0 color-mix(in oklab, currentColor 45%, transparent)",
					},
					{
						boxShadow:
							"0 0 0 3px color-mix(in oklab, currentColor 45%, transparent)",
					},
					{
						boxShadow:
							"0 0 0 3px color-mix(in oklab, currentColor 45%, transparent)",
					},
					{
						boxShadow:
							"0 0 0 0 color-mix(in oklab, currentColor 0%, transparent)",
					},
				],
				{ duration: 1600, easing: "ease-out" }
			);
			return;
		}
		if (now() >= deadline) {
			return;
		}
		frame = requestAnimationFrame(tick);
	};
	frame = requestAnimationFrame(tick);
	return () => {
		cancelled = true;
		cancelAnimationFrame(frame);
	};
}
