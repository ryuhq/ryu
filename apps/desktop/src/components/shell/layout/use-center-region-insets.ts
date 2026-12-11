import {
	type CSSProperties,
	type RefObject,
	useLayoutEffect,
	useState,
} from "react";

const CENTER_REGION_SELECTOR = '[data-region="center"]';

/**
 * Left and right offsets that keep an overlay spanning the shell (its parent)
 * over the workbench's center region only.
 *
 * The connection and update banners are laid over the shell so they never
 * push the chat down. Spanning the whole shell, they also covered the top of
 * an open side dock (its Context or Files content) and put their Retry button
 * over the dock. With no center region (other pages) the overlay keeps the
 * full width.
 */
export function useCenterRegionInsets(
	overlayRef: RefObject<HTMLElement | null>
): CSSProperties | undefined {
	const [insets, setInsets] = useState<CSSProperties | undefined>(undefined);
	useLayoutEffect(() => {
		const host = overlayRef.current?.parentElement;
		if (!host) {
			return;
		}
		let center: Element | null = null;
		const observer = new ResizeObserver(() => update());
		const update = () => {
			const next = host.querySelector(CENTER_REGION_SELECTOR);
			if (next !== center) {
				if (center) {
					observer.unobserve(center);
				}
				center = next;
				if (center) {
					observer.observe(center);
				}
			}
			if (!center) {
				setInsets(undefined);
				return;
			}
			const hostRect = host.getBoundingClientRect();
			const centerRect = center.getBoundingClientRect();
			const left = Math.max(0, Math.round(centerRect.left - hostRect.left));
			const right = Math.max(0, Math.round(hostRect.right - centerRect.right));
			setInsets((current) =>
				current?.left === left && current?.right === right
					? current
					: { left, right }
			);
		};
		observer.observe(host);
		// Resizes of the center (a dock opening) reach the observer above. A new
		// center element (another page) is caught here: at most one cheap
		// identity check per frame, so streaming chat text never forces layout.
		let frame = 0;
		const mutations = new MutationObserver(() => {
			if (frame) {
				return;
			}
			frame = requestAnimationFrame(() => {
				frame = 0;
				if (host.querySelector(CENTER_REGION_SELECTOR) !== center) {
					update();
				}
			});
		});
		mutations.observe(host, { childList: true, subtree: true });
		update();
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			mutations.disconnect();
		};
	}, [overlayRef]);
	return insets;
}
