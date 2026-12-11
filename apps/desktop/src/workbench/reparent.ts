/**
 * Moves a hosted workbench item's container into a new parent.
 *
 * WHY: a plain `append` of a subtree that holds an iframe makes the browser
 * reload that frame. For a sandboxed app frame that reload looks exactly like
 * the app navigating itself, so the host's navigation guard tears the bridge
 * down and blanks the frame (every app opened blank, 1 Dec 2026).
 * `moveBefore` is the state-preserving move: frames, focus and media keep
 * running. Engines without it (or a move it refuses, e.g. across documents)
 * fall back to `append`, and the caller is told so it can hand the frames in
 * that item a fresh document instead of a dead one.
 */

type MoveCapable = Element & {
	moveBefore?: (node: Node, child: Node | null) => void;
};

/** Returns `true` when the move kept the subtree's live state (no reload). */
export function moveIntoPreservingState(
	destination: Element,
	element: Element
): boolean {
	const target = destination as MoveCapable;
	if (
		typeof target.moveBefore === "function" &&
		element.isConnected &&
		destination.isConnected
	) {
		try {
			target.moveBefore(element, null);
			return true;
		} catch {
			// The engine refused the atomic move; a plain move still works.
		}
	}
	destination.append(element);
	return false;
}
