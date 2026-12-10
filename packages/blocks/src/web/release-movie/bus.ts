// The header's painted Ryu (release-mark.tsx) starts the hero's movie, but the
// header and the hero are separate trees. They meet on the document: the hero
// marks <html data-release-movie="ready|playing"> and listens for PLAY_EVENT,
// which the header mark dispatches when clicked.

export const PLAY_EVENT = "ryu:release-movie-play";

export type MovieState = "ready" | "playing";

/** Whether a hero on this page can play the movie. */
export const movieReady = () =>
	typeof document !== "undefined" &&
	document.documentElement.dataset.releaseMovie === "ready";

export function requestMoviePlay(): void {
	window.dispatchEvent(new Event(PLAY_EVENT));
}

export function setMovieState(state: MovieState | null): void {
	const root = document.documentElement;
	if (state) {
		root.dataset.releaseMovie = state;
	} else {
		delete root.dataset.releaseMovie;
	}
}

/** The header mark's centre, as a percentage position inside `frame`, or null. */
export function headerMarkIn(
	frame: Element
): { x: number; y: number; size: number } | null {
	const mark = document.querySelector("[data-site-header] [data-release-mark]");
	if (!mark) {
		return null;
	}
	const box = frame.getBoundingClientRect();
	const rect = mark.getBoundingClientRect();
	if (!(box.width && box.height)) {
		return null;
	}
	return {
		x: ((rect.left + rect.width / 2 - box.left) / box.width) * 100,
		y: ((rect.top + rect.height / 2 - box.top) / box.height) * 100,
		size: rect.width,
	};
}
