"use client";

// "On this page" for settings: the open tab's section titles, listed under that
// tab in the sidebar, as Discord's settings do.
//
// - The list is READ FROM THE PANE, not declared. Every settings pane already
//   heads its blocks with `SettingsSection`, whose title carries
//   `data-slot="settings-section-title"`. So a pane gets its list for free, a
//   new section shows up without touching a registry, and the list can never
//   name a section the pane does not render (a hidden plan-gated block, a
//   closed sub-page).
// - The frame (`ResizableSettingsLayout`) provides the pane's scroller through
//   `SettingsTocScrollerProvider`; a sidebar drops `<SettingsToc />` under its
//   active row and that is the whole wiring.
// - A pane with fewer than two titled sections renders nothing: one entry is
//   the tab's own name said twice.
//
// The marked entry follows the scroll position. A click scrolls the pane to
// that section and keeps it marked until the reader scrolls by hand, so the
// last short sections of a pane (which can never reach the top) stay
// selectable.

import { useLocalizedString } from "@ryu/i18n/react";
import { cn } from "@ryu/ui/lib/utils";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { SETTINGS_TOC_TITLE_SLOT } from "./settings-toc-slot.ts";

const TITLE_SELECTOR = `[data-slot="${SETTINGS_TOC_TITLE_SLOT}"]`;
const NESTED_SELECTOR =
	'[data-slot="settings-group-card"], [data-slot="settings-card"]';
/** Space kept above a section the list scrolled to. */
const SCROLL_OFFSET = 20;
/** How far down the pane the "you are reading this" line sits, at most. */
const READING_LINE_MAX = 140;
/** A list this short is the tab's own name said twice. */
const MIN_ENTRIES = 2;

const SettingsTocScrollerContext = createContext<HTMLElement | null>(null);

/** Hands the content pane's scroller to any {@link SettingsToc} in the frame. */
export function SettingsTocScrollerProvider({
	children,
	scroller,
}: {
	children: ReactNode;
	scroller: HTMLElement | null;
}) {
	return (
		<SettingsTocScrollerContext.Provider value={scroller}>
			{children}
		</SettingsTocScrollerContext.Provider>
	);
}

/** The titled sections on screen, in document order. Hidden ones are skipped. */
function readTitles(scroller: HTMLElement): HTMLElement[] {
	return Array.from(
		scroller.querySelectorAll<HTMLElement>(TITLE_SELECTOR)
	).filter(
		(element) =>
			element.getClientRects().length > 0 &&
			(element.textContent ?? "").trim() !== "" &&
			// A section inside a card is part of that card's section, not a
			// landmark of the pane.
			!element.closest(NESTED_SELECTOR)
	);
}

/** The section the reader is in: the last title above the reading line. */
function currentIndex(scroller: HTMLElement, titles: HTMLElement[]): number {
	if (titles.length === 0) {
		return -1;
	}
	const top = scroller.getBoundingClientRect().top;
	const atEnd =
		scroller.scrollTop > 0 &&
		scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
	if (atEnd) {
		return titles.length - 1;
	}
	const line = top + Math.min(scroller.clientHeight * 0.3, READING_LINE_MAX);
	let index = 0;
	for (const [i, title] of titles.entries()) {
		if (title.getBoundingClientRect().top <= line) {
			index = i;
		}
	}
	return index;
}

interface SettingsTocState {
	active: number;
	jump: (index: number) => void;
	labels: string[];
}

/**
 * The open pane's section titles and which one is being read. Rescans when the
 * pane's content changes (a tab switch, a sub-page, rows that load late).
 */
export function useSettingsToc(): SettingsTocState {
	const scroller = useContext(SettingsTocScrollerContext);
	const titles = useRef<HTMLElement[]>([]);
	// The entry a click chose, held until the reader scrolls by hand.
	const pinned = useRef<number | null>(null);
	const [labels, setLabels] = useState<string[]>([]);
	const [active, setActive] = useState(-1);

	useEffect(() => {
		if (!scroller) {
			titles.current = [];
			setLabels([]);
			setActive(-1);
			return;
		}
		let frame = 0;
		const follow = () => {
			if (pinned.current !== null) {
				return;
			}
			setActive(currentIndex(scroller, titles.current));
		};
		const scan = () => {
			frame = 0;
			const found = readTitles(scroller);
			const next = found.map((title) => (title.textContent ?? "").trim());
			titles.current = found;
			setLabels((previous) => {
				const same =
					previous.length === next.length &&
					previous.every((label, i) => label === next[i]);
				if (!same) {
					pinned.current = null;
				}
				return same ? previous : next;
			});
			follow();
		};
		const schedule = () => {
			if (!frame) {
				frame = requestAnimationFrame(scan);
			}
		};
		const release = () => {
			pinned.current = null;
		};
		scan();
		const mutations = new MutationObserver(schedule);
		mutations.observe(scroller, {
			characterData: true,
			childList: true,
			subtree: true,
		});
		const resizes = new ResizeObserver(schedule);
		resizes.observe(scroller);
		scroller.addEventListener("scroll", follow, { passive: true });
		// Scrolling by hand hands the mark back to the scroll position.
		scroller.addEventListener("wheel", release, { passive: true });
		scroller.addEventListener("touchmove", release, { passive: true });
		scroller.addEventListener("keydown", release);
		return () => {
			if (frame) {
				cancelAnimationFrame(frame);
			}
			mutations.disconnect();
			resizes.disconnect();
			scroller.removeEventListener("scroll", follow);
			scroller.removeEventListener("wheel", release);
			scroller.removeEventListener("touchmove", release);
			scroller.removeEventListener("keydown", release);
		};
	}, [scroller]);

	const jump = useCallback(
		(index: number) => {
			const title = titles.current[index];
			if (!(scroller && title)) {
				return;
			}
			pinned.current = index;
			setActive(index);
			const top =
				scroller.scrollTop +
				title.getBoundingClientRect().top -
				scroller.getBoundingClientRect().top -
				SCROLL_OFFSET;
			const still = window.matchMedia(
				"(prefers-reduced-motion: reduce)"
			).matches;
			scroller.scrollTo({
				behavior: still ? "auto" : "smooth",
				top: Math.max(0, top),
			});
		},
		[scroller]
	);

	return { active, jump, labels };
}

interface SettingsTocProps {
	className?: string;
	/** Names the list for a screen reader. */
	label?: string;
}

/**
 * The list itself: a hairline rail with one entry per section, indented under
 * the active sidebar row so the entries line up with that row's label. The
 * section being read is in full foreground with a bar on the rail; the bar
 * slides between entries when motion is allowed.
 *
 * Render it inside the active `SidebarMenuItem`, after its button.
 */
export function SettingsToc({
	className,
	label = "On this page",
}: SettingsTocProps) {
	const { active, jump, labels } = useSettingsToc();
	const localizedLabel = useLocalizedString(label);
	const list = useRef<HTMLUListElement>(null);
	const [bar, setBar] = useState<{ height: number; top: number } | null>(null);

	// The bar is measured, not computed: an entry wraps to two lines whenever
	// the sidebar is dragged narrow.
	useLayoutEffect(() => {
		const element = list.current;
		if (!element) {
			setBar(null);
			return;
		}
		const measure = () => {
			const entry = element.children[active] as HTMLElement | undefined;
			setBar(
				entry ? { height: entry.offsetHeight, top: entry.offsetTop } : null
			);
		};
		measure();
		const resizes = new ResizeObserver(measure);
		resizes.observe(element);
		return () => resizes.disconnect();
	}, [active, labels]);

	if (labels.length < MIN_ENTRIES) {
		return null;
	}
	// Section titles can repeat within a pane ("Advanced" twice), so a repeat
	// is keyed by which one it is.
	const seen = new Map<string, number>();
	const keys = labels.map((entry) => {
		const count = seen.get(entry) ?? 0;
		seen.set(entry, count + 1);
		return `${entry}#${count}`;
	});

	return (
		<nav
			aria-label={localizedLabel}
			// Hidden where the frame stacks the nav above the pane (a phone): there
			// the nav is a short strip, and the list would push the tabs out of it.
			className={cn("relative ms-4 mt-1 mb-2 max-md:hidden", className)}
			data-slot="settings-toc"
		>
			<ul
				className="relative flex flex-col border-sidebar-border border-s"
				ref={list}
			>
				{labels.map((entry, index) => (
					<li key={keys[index]}>
						<button
							aria-current={index === active ? "location" : undefined}
							className="block w-full rounded-md py-1.5 ps-4 pe-2 text-start text-muted-foreground text-sm leading-snug outline-hidden ring-sidebar-ring transition-colors duration-(--duration-fast) [overflow-wrap:anywhere] hover:text-sidebar-foreground focus-visible:ring-2 aria-[current=location]:font-medium aria-[current=location]:text-sidebar-foreground"
							onClick={() => jump(index)}
							type="button"
						>
							{entry}
						</button>
					</li>
				))}
			</ul>
			{bar ? (
				<span
					aria-hidden="true"
					className="pointer-events-none absolute start-0 top-0 w-0.5 rounded-full bg-sidebar-foreground motion-safe:transition-[transform,height] motion-safe:duration-200 motion-safe:ease-out"
					style={{
						height: Math.max(0, bar.height - 8),
						transform: `translateY(${bar.top + 4}px)`,
					}}
				/>
			) : null}
		</nav>
	);
}
