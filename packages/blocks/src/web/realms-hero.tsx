import type { ReactNode } from "react";
import {
	type ProductMockupRenderer,
	ProductRealmSelector,
} from "./product-realm-selector.tsx";
import { RealmsHeroSurface } from "./realms-hero-surface.tsx";
import StartupPrograms from "./startup-programs.tsx";

// A server component: only the hero surface needs the client (its seasonal sky
// follows the visitor's calendar and theme). The product realm cards below it are
// static markup and no longer ship or hydrate as client code.
export default function RealmsHero({
	cloudPageLive = false,
	hiddenProductIds,
	children,
	releaseTheme = false,
	renderProductMockup,
}: {
	/** Ryu Cloud's /cloud page is live: the Cloud card links there. */
	cloudPageLive?: boolean;
	/** Product slugs the host has not rolled out; their cards are left out. */
	hiddenProductIds?: readonly string[];
	/** Sections the host places between the partner strip and the product cards. */
	children?: ReactNode;
	/** The music video release theme (`marketing.release_theme`). */
	releaseTheme?: boolean;
	/** Each product card's UI mockup (see `ProductRealmSelector`). */
	renderProductMockup?: ProductMockupRenderer;
} = {}) {
	return (
		<div className="bg-background text-foreground" data-testid="realms-hero">
			<RealmsHeroSurface releaseTheme={releaseTheme} />
			<StartupPrograms
				className={
					// The painted sky ends at a cloud line, so the strip below it
					// needs air; the regular shader sky fades out on its own.
					releaseTheme
						? "mt-10 px-6 pb-0 md:mt-16 md:pb-0"
						: "mt-0 px-6 pb-0 md:mt-0 md:pb-0"
				}
			/>
			{children}
			<ProductRealmSelector
				cloudPageLive={cloudPageLive}
				hiddenProductIds={hiddenProductIds}
				renderMockup={renderProductMockup}
			/>
		</div>
	);
}
