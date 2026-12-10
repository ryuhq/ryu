import type { CSSProperties } from "react";
import styles from "./release-movie.module.css";

// Each piece of the stack is its own planet, painted in the film's style
// (tools/ryu-pdoom-gauge-film `?layer=planet`), so the falling planets and the
// constellation are told apart at a glance: the models' ringed violet, the
// tools' cratered amber, the agents' banded green, memory's ice-capped blue and
// the apps' pink with two moons.

const PLANET_ASSETS = "/content/release/pdoom/planets";

const KINDS: Record<string, string> = {
	Models: "models",
	Tools: "tools",
	Agents: "agents",
	Memory: "memory",
	Apps: "apps",
};

/** Every planet's painting, for preloading. */
export const PLANET_SOURCES = Object.values(KINDS).map(
	(kind) => `${PLANET_ASSETS}/${kind}.webp`
);

/** The planet for a piece, centred on its parent's origin, its globe `size` across. */
export function Planet({ piece, size }: { piece: string; size: string }) {
	const kind = KINDS[piece];
	if (!kind) {
		return null;
	}
	// The painting is twice the globe's size, so the ring and moons fit around it.
	return (
		<span
			aria-hidden="true"
			className={styles.planet}
			data-planet={kind}
			style={
				{
					"--planet-size": size,
					backgroundImage: `url(${PLANET_ASSETS}/${kind}.webp)`,
				} as CSSProperties
			}
		/>
	);
}
