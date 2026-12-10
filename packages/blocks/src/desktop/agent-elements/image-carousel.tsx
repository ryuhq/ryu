"use client";

/**
 * A ring of photos for a chat message that carries more than one image.
 *
 * Adapted from the Carousel block at bencho.dev/blocks/carousel (MIT). The
 * cards sit on a turntable seen slightly from above: the front one is full
 * size, the rest swing out to the sides and shrink as they go round the back.
 * Swipe, drag or use the arrow keys to turn it; tap the front card to open the
 * lightbox, tap any other card to bring it to the front.
 *
 * Three motions, three elements, one transform each: the slot carries where
 * the card is on the ring (written straight to the node per frame, so a drag
 * never waits on a render), the float carries a slow CSS drift, and the card
 * carries a sprung press under the pointer.
 *
 * The ring angle is never wrapped. `turn` counts up and down without limit;
 * taking it modulo N would send a card the long way round at the seam.
 */

import { useLiteralMessages } from "@ryu/i18n/react";
import { cn } from "@ryu/ui/lib/utils";
import type React from "react";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import styles from "./image-carousel.module.css";
import { CarouselCard } from "./image-carousel-card.tsx";
import {
	ANGLE,
	BOX_H,
	clamp,
	easeOut,
	FILL_GUTTER,
	MIN_FIT,
	MOST,
	mix,
	PAD,
	PERIOD,
	PULL,
	prefersStillness,
	ringRise,
	SETTLE_MS,
	STAGE_W,
	spotOf,
	TAP_SLOP,
	TOSS,
	turnFor,
	wrap,
	writeSpot,
} from "./image-carousel-ring.ts";
import { ImageLightbox, type LightboxImage } from "./image-lightbox.tsx";

interface CarouselStyle extends React.CSSProperties {
	"--image-carousel-period": string;
}

export interface ImageCarouselProps {
	/** Which edge of the message column the ring sits against. */
	align?: "end" | "start";
	className?: string;
	/** Open the lightbox when the front card is tapped. */
	enablePreview?: boolean;
	/** Two or more images, with URLs already passed through `safeMediaUrl`. */
	images: LightboxImage[];
	onAnnotate?: (image: LightboxImage) => void;
	/** `fixed` for a shrink-to-fit column, `fill` for a full-width one. */
	sizing?: "fill" | "fixed";
}

export function ImageCarousel({
	align = "start",
	className,
	enablePreview = true,
	images,
	onAnnotate,
	sizing = "fixed",
}: ImageCarouselProps) {
	const tl = useLiteralMessages();
	const n = images.length;
	const [still] = useState(prefersStillness);
	const frameRef = useRef<HTMLDivElement | null>(null);
	const slots = useRef<(HTMLDivElement | null)[]>([]);
	const cards = useRef<(HTMLDivElement | null)[]>([]);
	const turn = useRef(0);
	const raf = useRef(0);
	const drag = useRef<{
		lastX: number;
		lastT: number;
		moved: boolean;
		startTurn: number;
		startX: number;
		tapped: number | null;
		vx: number;
	} | null>(null);
	const [held, setHeld] = useState(false);
	const [front, setFront] = useState(0);
	const frontRef = useRef(0);
	const [fit, setFit] = useState(1);
	const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
	const originRef = useRef<HTMLElement | null>(null);
	/* card heights as each picture loads; one not loaded yet counts as the
	   full box, so the ring only ever shrinks once, when all have arrived */
	const heights = useRef<Map<number, number>>(new Map());
	const [tallest, setTallest] = useState(BOX_H);
	const reportHeight = useCallback(
		(index: number, height: number) => {
			heights.current.set(index, height);
			let max = 0;
			for (let i = 0; i < n; i++) {
				max = Math.max(max, heights.current.get(i) ?? BOX_H);
			}
			setTallest(max);
		},
		[n]
	);
	const rise = ringRise(tallest);

	/* the room decides the size: a phone draws the same ring smaller.
	   `fixed` reads its own capped width. `fill` sits in a column that
	   shrinks to its content, so it reads the room from the transcript's
	   scroll area instead: from its own left edge to the area's right edge. */
	const [fillWidth, setFillWidth] = useState(STAGE_W);
	useLayoutEffect(() => {
		const el = frameRef.current;
		if (!el || typeof ResizeObserver === "undefined") {
			return;
		}
		const room =
			sizing === "fill"
				? (el.closest('[data-slot="message-scroller-viewport"]') ??
					el.parentElement)
				: null;
		const measure = () => {
			if (room) {
				const avail =
					room.getBoundingClientRect().right -
					el.getBoundingClientRect().left -
					FILL_GUTTER;
				if (avail > 0) {
					const width = clamp(avail, STAGE_W * MIN_FIT, STAGE_W);
					setFillWidth(Math.round(width));
					setFit(width / STAGE_W);
				}
				return;
			}
			const width = el.getBoundingClientRect().width;
			if (width > 0) {
				setFit(clamp(width / STAGE_W, MIN_FIT, 1));
			}
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(room ?? el);
		return () => observer.disconnect();
	}, [sizing]);

	const paint = useCallback(() => {
		for (const [i, el] of slots.current.entries()) {
			if (i < n && el) {
				writeSpot(
					el,
					spotOf(i, turn.current, n, fit, rise.lean),
					ANGLE[i % ANGLE.length] ?? 0
				);
			}
		}
		const nextFront = wrap(Math.round(turn.current), n);
		if (nextFront !== frontRef.current) {
			frontRef.current = nextFront;
			setFront(nextFront);
		}
	}, [n, fit, rise.lean]);

	useLayoutEffect(paint, [paint]);
	useEffect(() => () => cancelAnimationFrame(raf.current), []);

	const glide = (to: number) => {
		cancelAnimationFrame(raf.current);
		const from = turn.current;
		if (still || from === to) {
			turn.current = to;
			paint();
			return;
		}
		const t0 = performance.now();
		const tick = (now: number) => {
			const p = Math.min(1, (now - t0) / SETTLE_MS);
			turn.current = mix(from, to, easeOut(p));
			paint();
			if (p < 1) {
				raf.current = requestAnimationFrame(tick);
			}
		};
		raf.current = requestAnimationFrame(tick);
	};

	const open = (index: number) => {
		if (!enablePreview) {
			return;
		}
		originRef.current = cards.current[index] ?? null;
		setLightboxIndex(index);
	};

	const slotIndexOf = (target: EventTarget | null): number | null => {
		if (!(target instanceof Element)) {
			return null;
		}
		const slot = target.closest("[data-carousel-index]");
		const raw = slot?.getAttribute("data-carousel-index");
		return raw === null || raw === undefined ? null : Number(raw);
	};

	const pull = PULL * Math.max(fit, 0.6);

	const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) {
			return;
		}
		cancelAnimationFrame(raf.current);
		drag.current = {
			lastT: event.timeStamp,
			lastX: event.clientX,
			moved: false,
			startTurn: turn.current,
			startX: event.clientX,
			tapped: slotIndexOf(event.target),
			vx: 0,
		};
		setHeld(true);
		try {
			event.currentTarget.setPointerCapture(event.pointerId);
		} catch {
			/* not a live pointer */
		}
	};

	const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
		const g = drag.current;
		if (!g) {
			return;
		}
		const dx = event.clientX - g.startX;
		if (!g.moved && Math.abs(dx) > TAP_SLOP) {
			g.moved = true;
		}
		const dt = Math.max(1, event.timeStamp - g.lastT);
		g.vx = (g.vx + (event.clientX - g.lastX) / dt) / 2;
		g.lastX = event.clientX;
		g.lastT = event.timeStamp;
		if (g.moved) {
			turn.current = g.startTurn - dx / pull;
			paint();
		}
	};

	const handlePointerUp = () => {
		const g = drag.current;
		if (!g) {
			return;
		}
		drag.current = null;
		setHeld(false);
		if (!g.moved) {
			if (g.tapped === null) {
				return;
			}
			if (g.tapped === wrap(Math.round(turn.current), n)) {
				glide(Math.round(turn.current));
				open(g.tapped);
				return;
			}
			glide(turnFor(g.tapped, turn.current, n));
			return;
		}
		const carry = clamp((-g.vx * TOSS) / pull, -MOST, MOST);
		glide(Math.round(turn.current + carry));
	};

	const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
		if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
			event.preventDefault();
			glide(Math.round(turn.current) + (event.key === "ArrowRight" ? 1 : -1));
			return;
		}
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			open(wrap(Math.round(turn.current), n));
		}
	};

	const stageW = Math.round(STAGE_W * fit);
	const stageH = Math.round(rise.stageH * fit);
	/* the ring's centre sits low enough that the back cards clear the top */
	const centreY = Math.round((PAD + rise.up) * fit);
	const frontImage = images[front];

	return (
		<div
			className={cn(
				styles.frame,
				align === "end" ? styles.alignEnd : styles.alignStart,
				className
			)}
			data-slot="message-image-carousel"
			data-testid="message-image-carousel"
			ref={frameRef}
			// Never sized from its own drawn size, so a window that grows again
			// gets the full-size ring back. `fixed` asks its column (a user
			// bubble) for the full ring and is capped by it; `fill` takes the
			// width measured from the scroll area above.
			style={{ width: sizing === "fill" ? fillWidth : STAGE_W }}
		>
			<div
				aria-label={tl("{count, plural, one {# image} other {# images}}", {
					count: n,
				})}
				aria-roledescription={tl("carousel")}
				className={styles.track}
				data-held={held}
				onKeyDown={handleKeyDown}
				onPointerCancel={handlePointerUp}
				onPointerDown={handlePointerDown}
				onPointerMove={handlePointerMove}
				onPointerUp={handlePointerUp}
				role="group"
				style={{ height: stageH, width: stageW }}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: the focused ring turns with the arrow keys and opens the front image with Enter
				tabIndex={0}
			>
				{images.map((image, i) => {
					const floatStyle: CarouselStyle = {
						"--image-carousel-period": `${PERIOD[i % PERIOD.length]}s`,
					};
					return (
						<div
							aria-hidden={i === front ? undefined : "true"}
							className={styles.slot}
							data-carousel-index={i}
							key={image.id}
							ref={(el) => {
								slots.current[i] = el;
							}}
							style={{ top: centreY }}
						>
							<div className={styles.float} style={floatStyle}>
								<CarouselCard
									cardRef={(el) => {
										cards.current[i] = el;
									}}
									image={image}
									isFront={i === front}
									off={held || still}
									onHeight={(height) => reportHeight(i, height)}
									zoomable={enablePreview}
								/>
							</div>
						</div>
					);
				})}
			</div>
			<p aria-live="polite" className={styles.counter}>
				{frontImage
					? tl("{position} of {total}", { position: front + 1, total: n })
					: null}
			</p>
			{enablePreview ? (
				<ImageLightbox
					images={images}
					initialIndex={lightboxIndex ?? 0}
					onAnnotate={onAnnotate}
					onClose={() => setLightboxIndex(null)}
					open={lightboxIndex !== null}
					originRef={originRef}
				/>
			) : null}
		</div>
	);
}
