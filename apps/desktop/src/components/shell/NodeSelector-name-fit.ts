import { type RefObject, useLayoutEffect, useState } from "react";

/** Space kept between the trigger and the pinned navigation cluster. */
const CLUSTER_GAP_PX = 8;

/**
 * Whether the computer name fits beside the sidebar's pinned navigation
 * cluster (back, forward, sidebar toggle, search).
 *
 * The trigger is right-aligned in the sidebar's top row while the cluster is
 * fixed at the window's inline-start corner, so the room for the name is the
 * gap between the two. A name that only partly fits used to show as
 * "Your comp…"; now the trigger shows the whole name or just the icon, and the
 * name stays in the tooltip, the accessible label and the menu.
 */
export function useComputerNameFits(
	/** An invisible copy of the name inside the trigger, at its natural width. */
	measureRef: RefObject<HTMLElement | null>,
	name: string
): boolean {
	const [fits, setFits] = useState(false);
	useLayoutEffect(() => {
		const measure = measureRef.current;
		const trigger = measure?.parentElement;
		// The sidebar's top row (a drag region); its right-aligned group opts out.
		const row =
			trigger?.closest<HTMLElement>(
				'[data-tauri-drag-region]:not([data-tauri-drag-region="false"])'
			) ?? trigger?.parentElement;
		if (!(trigger && measure && row)) {
			return;
		}
		const cluster = document.querySelector<HTMLElement>(
			'[data-slot="window-navigation-cluster"]'
		);
		const update = () => {
			const rowRect = row.getBoundingClientRect();
			const style = getComputedStyle(row);
			let start = rowRect.left + Number.parseFloat(style.paddingLeft);
			let end = rowRect.right - Number.parseFloat(style.paddingRight);
			const clusterRect = cluster?.getBoundingClientRect();
			const clusterOverRow =
				clusterRect &&
				clusterRect.width > 0 &&
				clusterRect.bottom > rowRect.top &&
				clusterRect.top < rowRect.bottom &&
				clusterRect.right > rowRect.left &&
				clusterRect.left < rowRect.right;
			if (clusterRect && clusterOverRow) {
				// The cluster covers one end of the row; the trigger sits at the other.
				if (clusterRect.left < start + rowRect.width / 2) {
					start = Math.max(start, clusterRect.right + CLUSTER_GAP_PX);
				} else {
					end = Math.min(end, clusterRect.left - CLUSTER_GAP_PX);
				}
			}
			const nameSlot = trigger.querySelector<HTMLElement>(
				"[data-computer-name]"
			);
			const nameShown = nameSlot ? nameSlot.getBoundingClientRect().width : 0;
			const gap = Number.parseFloat(getComputedStyle(trigger).columnGap) || 0;
			const withoutName =
				trigger.getBoundingClientRect().width -
				(nameShown > 0 ? nameShown + gap : 0);
			const needed = withoutName + gap + measure.getBoundingClientRect().width;
			setFits(needed <= end - start);
		};
		update();
		const observer = new ResizeObserver(update);
		observer.observe(row);
		observer.observe(measure);
		if (cluster) {
			observer.observe(cluster);
		}
		return () => observer.disconnect();
	}, [measureRef, name]);
	return fits;
}
