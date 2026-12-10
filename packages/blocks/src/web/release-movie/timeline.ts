// The release hero's movie, "p(doom) sky", as pure functions of time. It plays
// once per click, LOOP seconds, and ends as the page began (Ryu in the header):
//
//   calm      the sky; Ryu watches from the header.
//   chaos     the pieces of an AI stack fall as burning planets, nothing holding
//             them; each drops behind the clouds and, a beat later, explodes on
//             the ground beyond the horizon. p(doom) climbs.
//   foom      one meteor too big for anything hits. The blast wrecks the page,
//             its pieces piling on the floor; p(doom) pins.
//   rebuild   Ryu flies down from the header and puts the page back together.
//   catch     Ryu catches the next five planets and strings them into a
//             constellation, each showing what Ryu does with it; p(doom) falls.
//   dawn      the constellation shines, dawn breaks, Ryu flies home.
//
// Positions are percentages of the hero (x across, y down).

export const LOOP = 88;

export const clamp = (value: number, low = 0, high = 1) =>
	Math.min(high, Math.max(low, value));
const easeOut = (value: number) => 1 - (1 - value) ** 3;
const easeInOut = (value: number) =>
	value < 0.5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2;
/** 0 before `start`, 1 after `start + length`, eased between. */
export const ramp = (
	t: number,
	start: number,
	length: number,
	ease = easeInOut
) => ease(clamp((t - start) / length));
const mix = (from: number, to: number, amount: number) =>
	from + (to - from) * amount;

/** Linear interpolation through `[time, value]` keys. */
export function keyed(
	t: number,
	keys: readonly (readonly [number, number])[]
): number {
	const first = keys[0];
	if (!first || t <= first[0]) {
		return first?.[1] ?? 0;
	}
	for (let index = 1; index < keys.length; index++) {
		const [time, value] = keys[index] as readonly [number, number];
		const [previousTime, previousValue] = keys[index - 1] as readonly [
			number,
			number,
		];
		if (t <= time) {
			return mix(
				previousValue,
				value,
				easeInOut((t - previousTime) / (time - previousTime))
			);
		}
	}
	return keys.at(-1)?.[1] ?? 0;
}

/** p(doom), in percent. */
export const doomAt = (t: number) =>
	keyed(t, [
		[0, 3],
		[5, 3],
		[21, 52],
		[25.5, 58],
		[26.2, 100],
		[34, 100],
		[40, 72],
		[43, 70],
		[73, 8],
		[80, 3],
		[LOOP, 3],
	]);

export type Scene = "calm" | "chaos" | "foom" | "rebuild" | "catch" | "dawn";

export function sceneAt(t: number): Scene {
	if (t < 5) {
		return "calm";
	}
	if (t < FOOM_START) {
		return "chaos";
	}
	if (t < RYU_RETURN) {
		return "foom";
	}
	if (t < CATCH_START) {
		return "rebuild";
	}
	return t < 74 ? "catch" : "dawn";
}

// --- chaos: shooting stars nobody catches ---------------------------------

export const PIECES = ["Models", "Tools", "Agents", "Memory", "Apps"] as const;

export const CHAOS = [
	{ x: 18, at: 5 },
	{ x: 82, at: 8 },
	{ x: 36, at: 11 },
	{ x: 64, at: 14 },
	{ x: 50, at: 17 },
] as const;
export const CHAOS_FALL = 2.4;
/** How long a lost planet takes, out of sight behind the clouds, to reach the ground. */
export const CHAOS_DELAY = 0.8;
/** When the lost planet that fell at `at` explodes on the ground beyond the horizon. */
export const chaosImpact = (at: number) => at + CHAOS_FALL + CHAOS_DELAY;
/** Where a falling star meets the horizon, beyond the cloud sea. */
export const HORIZON_Y = 66;

export interface FallingStar {
	key: string;
	label: string;
	opacity: number;
	/** Size, shrinking as it falls away into the distance. */
	scale: number;
	x: number;
	y: number;
}

export function chaosStars(t: number): FallingStar[] {
	const stars: FallingStar[] = [];
	CHAOS.forEach(({ x, at }, index) => {
		const fall = (t - at) / CHAOS_FALL;
		if (fall < 0 || fall > 1) {
			return;
		}
		stars.push({
			key: `chaos-${index}`,
			label: PIECES[index] ?? "",
			x: mix(x - 14, x, fall),
			y: mix(-6, HORIZON_Y, fall ** 1.6),
			scale: mix(1.1, 0.35, fall),
			opacity: fall > 0.85 ? (1 - fall) / 0.15 : 1,
		});
	});
	return stars;
}

/** Each lost star's explosion beyond the horizon: the film's boom frame showing, if any. */
export function chaosBooms(
	t: number,
	frames: number
): { key: string; x: number; frame: number }[] {
	return CHAOS.flatMap(({ x, at }, index) => {
		const frame = Math.floor((t - chaosImpact(at)) * 12);
		return frame >= 0 && frame < frames
			? [{ key: `boom-${index}`, x, frame }]
			: [];
	});
}

/** The glow where each lost star burned up beyond the horizon. */
export function chaosFlashes(
	t: number
): { key: string; x: number; strength: number }[] {
	return CHAOS.flatMap(({ x, at }, index) => {
		const since = t - chaosImpact(at);
		return since >= 0 && since < 2.2
			? [
					{
						key: `flash-${index}`,
						x,
						strength: since < 0.2 ? since / 0.2 : 1 - (since - 0.2) / 2,
					},
				]
			: [];
	});
}

// --- catch: Ryu catches five and builds the constellation -----------------

export interface Feature {
	body: string;
	label: (typeof PIECES)[number];
	title: string;
}

/** What Ryu does with each piece it catches (one line each, for the cards). */
export const FEATURES: readonly Feature[] = [
	{
		label: "Models",
		title: "Gateway",
		body: "One endpoint in front of every model and provider.",
	},
	{
		label: "Tools",
		title: "Tools and MCP",
		body: "Plug tools in once; every agent can use them.",
	},
	{
		label: "Agents",
		title: "Agents",
		body: "Run your coding and chat agents side by side.",
	},
	{
		label: "Memory",
		title: "Memory",
		body: "Context that follows you across chats and agents.",
	},
	{
		label: "Apps",
		title: "Apps",
		body: "Add apps and plugins from the Store.",
	},
];

export const CATCH_START = 43;
export const CATCH_EVERY = 6;
export const CATCH_FALL = 1.6;
export const CATCH_FLY = 1;
/** Where the caught stars settle, clear of the header and the headline. */
export const NODES = [
	{ x: 13, y: 20 },
	{ x: 27, y: 13 },
	{ x: 50, y: 10 },
	{ x: 73, y: 13 },
	{ x: 87, y: 20 },
] as const;
const CATCH_X = [22, 74, 34, 66, 50] as const;
const CATCH_Y = 30;

export const catchAt = (index: number) => CATCH_START + index * CATCH_EVERY;

export interface CaughtStar {
	key: string;
	label: string;
	/** Settled in the constellation. */
	placed: boolean;
	x: number;
	y: number;
}

/** The catch wave's stars: falling toward Ryu, held, flying to their node, or placed. */
export function catchStars(t: number): CaughtStar[] {
	const stars: CaughtStar[] = [];
	for (const [index, node] of NODES.entries()) {
		const start = catchAt(index);
		const caught = start + CATCH_FALL;
		const placed = caught + CATCH_FLY;
		if (t < start) {
			continue;
		}
		const x = CATCH_X[index] ?? 50;
		const label = PIECES[index] ?? "";
		if (t < caught) {
			const fall = (t - start) / CATCH_FALL;
			stars.push({
				key: `catch-${index}`,
				label,
				x: mix(x + 10, x, fall),
				y: mix(-6, CATCH_Y - 4, fall),
				placed: false,
			});
		} else if (t < placed) {
			const fly = ramp(t, caught, CATCH_FLY);
			stars.push({
				key: `catch-${index}`,
				label,
				x: mix(x, node.x, fly),
				y: mix(CATCH_Y - 4, node.y, fly),
				placed: false,
			});
		} else {
			stars.push({
				key: `catch-${index}`,
				label,
				x: node.x,
				y: node.y,
				placed: true,
			});
		}
	}
	return stars;
}

/** How much of each constellation line (node i to i+1) is drawn, 0 to 1. */
export function constellationLines(t: number): number[] {
	return NODES.slice(1).map((_, index) =>
		ramp(t, catchAt(index + 1) + CATCH_FALL + CATCH_FLY - 0.2, 0.8)
	);
}

/** How bright the constellation is: a steady glow, lit up while it rebuilds the page, gone by the loop's end. */
export const constellationGlow = (t: number) =>
	keyed(t, [
		[CATCH_START, 0.6],
		[72, 0.6],
		[75, 1],
		[81, 1],
		[86, 0],
		[LOOP, 0],
	]);

/** The whole constellation fading out at the loop's end (1 to 0), so the next loop starts clear. */
export const constellationFade = (t: number) => 1 - ramp(t, 81, 5);

/** The feature card showing, if any, and how far in or out it is (0 to 1). */
export function activeCard(
	t: number
): { feature: Feature; index: number; shown: number } | null {
	for (const [index, feature] of FEATURES.entries()) {
		const open = catchAt(index) + CATCH_FALL + CATCH_FLY;
		const close = open + CATCH_EVERY - CATCH_FLY - 0.4;
		if (t >= open && t < close) {
			const shown = Math.min(
				ramp(t, open, 0.35, easeOut),
				1 - ramp(t, close - 0.35, 0.35)
			);
			return { feature, index, shown };
		}
	}
	return null;
}

// --- Ryu ------------------------------------------------------------------

export const RYU_HOME = { x: 50, y: 24 } as const;

export interface RyuPose {
	opacity: number;
	/** Tilt in degrees. */
	rotate: number;
	x: number;
	y: number;
}

// Ryu's rebuild route: dive to the pile, hop along the floor flinging the
// letters home in order, swing up to the buttons, sweep the header, go home.
const REBUILD_X: readonly (readonly [number, number])[] = [
	[28, 50],
	[29.6, 50],
	[32.6, 10],
	[33.5, 10],
	[38.5, 90],
	[39.2, 52],
	[39.7, 20],
	[41.4, 84],
	[42.8, RYU_HOME.x],
];
const REBUILD_Y: readonly (readonly [number, number])[] = [
	[28, RYU_HOME.y],
	[29.6, RYU_HOME.y],
	[32.6, 86],
	[38.5, 86],
	[39.2, 62],
	[39.7, 9],
	[41.4, 9],
	[42.8, RYU_HOME.y],
];

function rebuildPose(t: number): RyuPose {
	// Hopping along the floor (and the header), leaning into each hop.
	const busy =
		(t >= 33.5 && t < 38.5) || (t >= 39.7 && t < 41.4)
			? Math.sin((t - 33.5) * 8)
			: 0;
	return {
		x: keyed(t, REBUILD_X),
		y: keyed(t, REBUILD_Y) - Math.abs(busy) * 4,
		rotate: busy * 12,
		opacity: 1,
	};
}

export function ryuPose(t: number): RyuPose {
	const home = { ...RYU_HOME, rotate: 0, opacity: 1 };
	if (t >= 28 && t < CATCH_START) {
		return rebuildPose(t);
	}
	// Catching: go under each star as it falls, then drift back.
	for (const [index] of NODES.entries()) {
		const start = catchAt(index);
		if (t >= start - 0.4 && t < start + CATCH_EVERY - 0.4) {
			const x = CATCH_X[index] ?? 50;
			const out = ramp(t, start - 0.4, 1.2);
			const back = ramp(t, start + CATCH_FALL + 0.6, 1.6);
			const catchHop =
				Math.sin(clamp((t - (start + CATCH_FALL - 0.2)) / 0.4) * Math.PI) * 2;
			return {
				x: mix(mix(RYU_HOME.x, x, out), RYU_HOME.x, back),
				y: mix(mix(RYU_HOME.y, CATCH_Y + 6, out), RYU_HOME.y, back) - catchHop,
				rotate: (x < 50 ? -1 : 1) * 8 * out * (1 - back),
				opacity: 1,
			};
		}
	}
	return home;
}

// --- foom: the one too big to catch ----------------------------------------

export const FOOM_START = 21.5;
export const FOOM_IMPACT = 25.5;
export const FOOM_X = 62;
/** When Ryu leaves the header for the hero: after the big one, to rebuild. */
export const RYU_ENTER = FOOM_IMPACT + 2.5;
/** When Ryu is home over the headline and the rebuild can begin. */
export const RYU_RETURN = 30.5;

/** The big meteor's fall: from the top left toward the horizon, growing. */
export function foomBolide(
	t: number
): { x: number; y: number; scale: number } | null {
	if (t < FOOM_START || t >= FOOM_IMPACT) {
		return null;
	}
	const fall = ((t - FOOM_START) / (FOOM_IMPACT - FOOM_START)) ** 2.2;
	return {
		x: mix(-8, FOOM_X, fall),
		y: mix(-12, HORIZON_Y, fall),
		scale: mix(0.6, 2.2, fall),
	};
}

/** The explosion's frame (the film's boom, on twos at 12 a second), or null. */
export function foomBoomFrame(t: number, frames: number): number | null {
	const since = t - FOOM_IMPACT;
	if (since < 0) {
		return null;
	}
	const frame = Math.floor(since * 12);
	return frame < frames ? frame : null;
}

/**
 * The blasts' push on the cloud sea: each spreads it outward from its point of
 * impact (`stretch`) and bounces it (`y`, in px), ringing out and settling.
 * The big one pushes hardest; the origin follows the latest blast.
 */
export function cloudShove(t: number): {
	y: number;
	stretch: number;
	x: number;
} {
	let y = 0;
	let stretch = 0;
	let x = FOOM_X;
	for (const { at, x: hit } of CHAOS) {
		const since = t - chaosImpact(at);
		if (since >= 0 && since < 2) {
			const ring = Math.exp(-since * 2.5);
			y += 7 * ring * Math.cos(since * 12);
			stretch += 0.025 * ring;
			x = hit;
		}
	}
	const since = t - FOOM_IMPACT;
	if (since >= 0 && since < 5) {
		const ring = Math.exp(-since * 1.1);
		y += 30 * ring * Math.cos(since * 8);
		stretch += 0.1 * ring;
		x = FOOM_X;
	}
	return { y, stretch, x };
}

/** The white flash of impact. */
export const foomFlash = (t: number) =>
	t < FOOM_IMPACT ? 0 : clamp(1 - (t - FOOM_IMPACT) / 0.7);

/** The smoke hanging over the horizon after impact. */
export const foomSmoke = (t: number) =>
	keyed(t, [
		[FOOM_IMPACT, 0],
		[FOOM_IMPACT + 1, 1],
		[RYU_RETURN + 1, 0.8],
		[40, 0],
		[LOOP, 0],
	]);

/** The screen shake at impact, as a pixel offset. */
export function quake(t: number): { x: number; y: number } {
	const since = t - FOOM_IMPACT;
	if (since < 0 || since > 1.1) {
		return { x: 0, y: 0 };
	}
	const strength = 14 * (1 - since / 1.1);
	return {
		x: Math.sin(since * 70) * strength,
		y: Math.cos(since * 53) * strength * 0.7,
	};
}

/** The warm light of dawn over the rebuilt page. */
export const dawn = (t: number) =>
	keyed(t, [
		[74, 0],
		[78, 0.55],
		[82, 0.55],
		[86.5, 0],
		[LOOP, 0],
	]);
