// apps/desktop/src/components/PageUnavailable.tsx
//
// The one design for "this page cannot be shown": an app that is turned off, an
// address no app provides, a feature not rolled out to this account. Every such
// page draws the same icon tile, title, one-sentence reason and at most one
// action, so they read as one state of the app instead of three different pages.

import { PackageIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from "@ryu/ui/components/empty.tsx";
import type { ReactNode } from "react";

export function PageUnavailable({
	action,
	description,
	icon = PackageIcon,
	title,
}: {
	/** The single way forward, when there is one. */
	action?: ReactNode;
	/** One plain sentence: why the page is not here. */
	description: ReactNode;
	icon?: IconSvgElement;
	title: ReactNode;
}) {
	return (
		<div
			className="flex h-full min-h-0 items-center justify-center p-6"
			data-slot="page-unavailable"
		>
			<Empty>
				<EmptyHeader>
					<EmptyMedia variant="icon">
						<HugeiconsIcon icon={icon} />
					</EmptyMedia>
					<EmptyTitle>{title}</EmptyTitle>
					<EmptyDescription>{description}</EmptyDescription>
				</EmptyHeader>
				{action ? <EmptyContent>{action}</EmptyContent> : null}
			</Empty>
		</div>
	);
}
