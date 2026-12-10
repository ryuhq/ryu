"use client";

import {
	Fragment,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
} from "react";
import { useMovieTime } from "./clock.ts";
import { quake } from "./timeline.ts";
import {
	type Bounds,
	type Debris,
	measureBounds,
	REBUILD_PARTS,
	wreckActive,
	wreckPose,
} from "./wreck-motion.ts";

// The blast wrecks the page and the constellation rebuilds it (the motion is
// wreck-motion.ts). The headline keeps its text: while it is wrecked its
// letters are split into pieces that fly and fall, and they are whole again
// otherwise (and on the server). The buttons and the site header's links are
// thrown as whole parts. Every piece lands on the hero's floor: its floor and
// walls are measured once, when the blast hits, and kept until the rebuild.

const HERO = '[data-testid="hero-surface"]';

/** Each piece's floor and walls for the current wreck, measured on first need. */
const bounds = new WeakMap<Element, Bounds>();

function boundsOf(piece: Element | null | undefined): Bounds | undefined {
	if (!(piece instanceof HTMLElement)) {
		return undefined;
	}
	const known = bounds.get(piece);
	if (known) {
		return known;
	}
	const hero = document.querySelector(HERO);
	if (!hero) {
		return undefined;
	}
	const measured = measureBounds(piece, hero);
	bounds.set(piece, measured);
	return measured;
}

/** Forgets the measured bounds of `pieces` (the wreck is over). */
function forget(pieces: Iterable<Element | null>) {
	for (const piece of pieces) {
		if (piece) {
			bounds.delete(piece);
		}
	}
}

const debrisTransform = (debris: Debris | null) =>
	debris
		? `translate(${debris.x}px, ${debris.y}px) rotate(${debris.rotate}deg)`
		: undefined;

/** The headline text, its letters thrown by the blast and put back after. */
export function MovieHeadline({ text }: { text: string }) {
	const t = useMovieTime();
	const letters = [...text];
	const count = letters.length;
	const nodes = useRef<(HTMLSpanElement | null)[]>([]);
	const wrecked = t !== null && wreckActive(t);
	// Place each letter once it can be measured: the first wrecked frame renders
	// them in place, then they fly with their own floor.
	useLayoutEffect(() => {
		if (t === null) {
			return;
		}
		if (!wrecked) {
			forget(nodes.current);
			return;
		}
		nodes.current.forEach((node, at) => {
			if (node) {
				const debris = wreckPose(t, at, count, { bounds: boundsOf(node) });
				node.style.transform = debrisTransform(debris) ?? "";
			}
		});
	});
	if (!wrecked) {
		return <>{text}</>;
	}
	let index = 0;
	// Words stay whole for line breaking; each letter inside moves on its own.
	return (
		<>
			{text.split(" ").map((word, wordIndex) => {
				const pieces = [...word].map((letter) => {
					const at = index++;
					return (
						<span
							key={at}
							ref={(node) => {
								nodes.current[at] = node;
							}}
							style={{ display: "inline-block" }}
						>
							{letter}
						</span>
					);
				});
				index++; // the space
				// The space stays a plain text space between words, as in the whole
				// headline, so the split headline is exactly as wide.
				return (
					<Fragment key={`${word}-${wordIndex}`}>
						{wordIndex > 0 ? " " : null}
						<span style={{ display: "inline-block", whiteSpace: "nowrap" }}>
							{pieces}
						</span>
					</Fragment>
				);
			})}
		</>
	);
}

/** A part of the page the blast throws whole (the buttons), at `index` for its own path. */
export function MovieWreck({
	children,
	index,
}: {
	children: ReactNode;
	index: number;
}) {
	const t = useMovieTime();
	const node = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const part = node.current;
		if (!part || t === null) {
			return;
		}
		if (!wreckActive(t)) {
			forget([part]);
			part.style.transform = "";
			return;
		}
		const debris = wreckPose(t, 100 + index, 2, {
			power: 0.7,
			back: REBUILD_PARTS + index * 0.2,
			bounds: boundsOf(part),
		});
		part.style.transform = debrisTransform(debris) ?? "";
	});
	return <div ref={node}>{children}</div>;
}

/** Shakes its content on impact. */
export function MovieShake({
	children,
	className,
}: {
	children: ReactNode;
	className?: string;
}) {
	const t = useMovieTime();
	const offset = t === null ? { x: 0, y: 0 } : quake(t);
	return (
		<div
			className={className}
			style={
				offset.x || offset.y
					? { transform: `translate(${offset.x}px, ${offset.y}px)` }
					: undefined
			}
		>
			{children}
		</div>
	);
}

// The header's pieces the blast throws: its links, buttons, badge and glowing
// download beam (thrown whole with its button), outermost only.
const HEADER_PIECES = 'a, button, [data-slot="badge"], [data-beam]';

function headerPieces(header: Element): HTMLElement[] {
	// The logo link holds Ryu, who is away in the movie, so it stays; what else
	// it holds (the badge) is thrown on its own.
	const all = [...header.querySelectorAll<HTMLElement>(HEADER_PIECES)].filter(
		(piece) => !piece.querySelector("[data-release-mark]")
	);
	return all.filter(
		(piece) => !all.some((other) => other !== piece && other.contains(piece))
	);
}

/** Throws the site header's pieces with the rest of the page (it lives outside the hero). */
export function useHeaderWreck(): void {
	const t = useMovieTime();
	const found = useRef<HTMLElement[] | null>(null);
	useEffect(() => {
		const header = document.querySelector("[data-site-header]");
		if (!header || t === null) {
			return;
		}
		const shake = quake(t);
		const bar = header as HTMLElement;
		bar.style.translate = shake.x || shake.y ? `${shake.x}px ${shake.y}px` : "";
		if (!wreckActive(t)) {
			const pieces = found.current ?? [];
			found.current = null;
			forget(pieces);
			for (const piece of pieces) {
				piece.style.transform = "";
			}
			return;
		}
		found.current ??= headerPieces(header);
		const pieces = found.current;
		pieces.forEach((piece, index) => {
			const debris = wreckPose(t, 200 + index, pieces.length + 200, {
				power: 0.8,
				back: REBUILD_PARTS + 0.6 + index * 0.12,
				bounds: boundsOf(piece),
			});
			piece.style.transform = debrisTransform(debris) ?? "";
		});
	}, [t]);
	useEffect(
		() => () => {
			const header = document.querySelector("[data-site-header]");
			if (!header) {
				return;
			}
			(header as HTMLElement).style.translate = "";
			for (const piece of headerPieces(header)) {
				piece.style.transform = "";
			}
		},
		[]
	);
}
