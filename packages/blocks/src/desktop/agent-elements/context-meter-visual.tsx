"use client";

import { activeLocale, numberFormatter } from "@ryu/i18n/lite";
import { cn } from "@ryu/ui/lib/utils";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
	type CSSProperties,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import styles from "./context-meter.module.css";

/* ── Context meter visuals ────────────────────────────────────────────────────
 *
 * The shared look of every surface that says how full a model's context is:
 * the composer's hover card and the Context panel. One stacked bar (a piece per
 * kind of content, the free room as a faint tail), a big figure that rolls to
 * whatever it is showing, and chips that light their piece when pointed at.
 *
 * Layout and motion follow Bencho's Context meter block (bencho.dev, MIT).
 */

const DIGIT = /\p{Nd}/u;

/** Custom properties the meter's CSS module reads. */
interface MeterStyle extends CSSProperties {
	"--ctx-bar-h"?: string;
	"--ctx-delay"?: string;
	"--ctx-grow"?: number;
}

/** Type the meter's custom properties at the call site. */
function meterStyle(style: MeterStyle): CSSProperties {
	return style;
}

/** `175.6K`-style headline count in the reader's locale. */
export function formatCompactTokens(value: number): string {
	const locale = activeLocale();
	const tag = !locale || /^en(?:-|$)/iu.test(locale) ? "en-US" : locale;
	return numberFormatter(tag, {
		compactDisplay: "short",
		maximumFractionDigits: 1,
		minimumFractionDigits: 0,
		notation: "compact",
	}).format(value);
}

/** True one frame after mount, so first paint can grow out of nothing. */
export function useEntered(): boolean {
	const [entered, setEntered] = useState(false);
	useEffect(() => {
		const frame = requestAnimationFrame(() => setEntered(true));
		return () => cancelAnimationFrame(frame);
	}, []);
	return entered;
}

/**
 * The big number. A digit that changes rises a hair out of a 2px blur and lands
 * a touch past its mark, left to right 70ms apart: from below when the figure
 * grows, from above when it shrinks. Digits are keyed by place (counted from
 * the right) and value, so one that did not change never moves.
 */
export function RollingFigure({
	className,
	text,
	value,
}: {
	className?: string;
	text: string;
	value: number;
}) {
	const reduce = useReducedMotion();
	const last = useRef(value);
	const up = useRef(true);
	if (value !== last.current) {
		up.current = value > last.current;
		last.current = value;
	}
	const chars = [...text];
	return (
		<span className={cn("relative tabular-nums", className)}>
			<span className="sr-only">{text}</span>
			<span aria-hidden="true" className={styles.roll}>
				{chars.map((c, i) => {
					const place = chars.length - 1 - i;
					if (!DIGIT.test(c)) {
						return (
							<span className={styles.sym} key={`s${place}`}>
								{c}
							</span>
						);
					}
					return (
						<span className={styles.wheel} key={`p${place}`}>
							<AnimatePresence initial={false} mode="popLayout">
								<motion.span
									animate={{ y: "0em", opacity: 1, filter: "blur(0px)" }}
									className={styles.digit}
									exit={{
										opacity: 0,
										filter: "blur(2px)",
										transition: { duration: reduce ? 0 : 0.16 },
									}}
									initial={
										reduce
											? false
											: {
													y: up.current ? "0.18em" : "-0.18em",
													opacity: 0,
													filter: "blur(2px)",
												}
									}
									key={c}
									transition={{
										duration: reduce ? 0 : 0.5,
										ease: [0.34, 1.45, 0.64, 1],
										delay: reduce ? 0 : i * 0.07,
									}}
								>
									{c}
								</motion.span>
							</AnimatePresence>
						</span>
					);
				})}
			</span>
		</span>
	);
}

/** One piece of the bar. `className` carries its fill. */
export interface MeterSegment {
	className: string;
	key: string;
	label: string;
	/** Real token count, for the figure and the chip. */
	tokens: number;
	/** Drawn share when it must differ from `tokens` (scaled to fit). */
	weight?: number;
}

/** Key the bar reports when the free room is pointed at. */
export const ROOM_KEY = "__room";

/**
 * The stacked bar. On first paint every piece grows out of nothing, a beat
 * apart, then later changes ease the widths in place: the order is fixed, so a
 * piece that grows never jumps past its neighbours.
 */
export function ContextStackBar({
	height = 40,
	hot,
	onHot,
	room,
	segments,
}: {
	height?: number;
	hot: string | null;
	onHot: (key: string | null) => void;
	/** Free tokens left in the window; omit when the window is unknown. */
	room?: number;
	segments: MeterSegment[];
}) {
	const entered = useEntered();
	const drawn = segments.filter((s) => (s.weight ?? s.tokens) > 0);
	if (drawn.length === 0 && !(room && room > 0)) {
		return null;
	}
	return (
		<div
			aria-hidden="true"
			className={styles.bar}
			onPointerLeave={() => onHot(null)}
			style={meterStyle({ "--ctx-bar-h": `${height}px` })}
		>
			{drawn.map((s, n) => (
				<i
					className={cn(styles.seg, s.className)}
					data-dim={(hot !== null && hot !== s.key) || undefined}
					data-entered={entered || undefined}
					key={s.key}
					onPointerEnter={() => onHot(s.key)}
					style={meterStyle({
						"--ctx-grow": entered ? (s.weight ?? s.tokens) : 0,
						"--ctx-delay": entered ? `${n * 55}ms` : "0ms",
					})}
				/>
			))}
			{room && room > 0 ? (
				<i
					className={cn(styles.seg, styles.room, "text-foreground")}
					data-dim={(hot !== null && hot !== ROOM_KEY) || undefined}
					data-entered={entered || undefined}
					onPointerEnter={() => onHot(ROOM_KEY)}
					style={meterStyle({
						// Starts full so the pieces visibly push into it.
						"--ctx-grow": entered
							? room
							: room + drawn.reduce((a, s) => a + (s.weight ?? s.tokens), 0),
					})}
				/>
			) : null}
		</div>
	);
}

/** A legend chip: swatch plus name, lighting its piece of the bar. */
export function ContextChip({
	children,
	hot,
	onHot,
	segment,
}: {
	children?: ReactNode;
	hot: string | null;
	onHot: (key: string | null) => void;
	segment: Pick<MeterSegment, "className" | "key" | "label">;
}) {
	const on = hot === segment.key;
	return (
		<button
			className={cn(
				styles.chip,
				"inline-flex h-8 cursor-default items-center gap-2 rounded-full px-3 text-(length:--text-detail) text-foreground",
				on ? "bg-foreground/12" : "bg-foreground/6"
			)}
			data-on={on || undefined}
			onBlur={() => onHot(null)}
			onFocus={() => onHot(segment.key)}
			onPointerEnter={() => onHot(segment.key)}
			type="button"
		>
			<ContextSwatch className={segment.className} />
			{children ?? segment.label}
		</button>
	);
}

export function ContextSwatch({ className }: { className: string }) {
	return (
		<i
			aria-hidden="true"
			className={cn("block size-2 shrink-0 rounded-[2px]", className)}
		/>
	);
}

/** The card's one action: a solid pill. */
export function ContextAction({
	children,
	onClick,
}: {
	children: ReactNode;
	onClick: () => void;
}) {
	return (
		<button
			className={cn(
				styles.action,
				"h-7 rounded-full bg-foreground px-3 font-medium text-(length:--text-detail) text-background"
			)}
			onClick={onClick}
			type="button"
		>
			{children}
		</button>
	);
}
