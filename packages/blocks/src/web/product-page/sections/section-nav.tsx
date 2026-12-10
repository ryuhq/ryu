export interface ProductSectionNavItem {
	readonly id: string;
	readonly label: string;
}

/**
 * Scroll margin for a section the dock links to: the floating site header
 * (4.5rem), with room to spare.
 */
export const SECTION_ANCHOR_CLASS = "scroll-mt-32";

/** Fewer anchors than this and a sub-nav is noise. */
export const MIN_SECTION_NAV_ITEMS = 3;

/**
 * Where the dock floats: the bottom centre of the viewport. From `md` up it
 * sits near the bottom edge, under the site header (z-50). On phones it rests
 * above the mobile tab bar and its raised Download button (6rem plus the safe
 * area), one layer over that bar's blur (z-51) so the pill stays crisp, and it
 * steps aside while one of the bar's sheets is open (`hidden`, since the
 * scroll animation owns `visibility`). It also steps aside while the cookie
 * banner (apps/web, `data-cookie-banner-open`) holds the bottom of the screen.
 * The wrapper spans the viewport but takes no clicks; only the pill inside does.
 *
 * `section-dock` (apps/web/src/public-pages.css) ties it to the page scroll:
 * it rises in once the hero starts to leave and slips away over the footer.
 * Without that stylesheet, or without scroll timelines, it is always shown.
 */
export const SECTION_NAV_DOCK_CLASS =
	"section-dock pointer-events-none fixed inset-x-0 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-51 flex justify-center px-3 md:bottom-6 md:z-40 md:px-20 print:hidden [body:has([data-mobile-nav][data-sheet-open])_&]:hidden [body:has([data-cookie-banner-open])_&]:hidden";

const DOCK_LINK_CLASS =
	"inline-flex h-10 items-center whitespace-nowrap rounded-full px-3.5 font-medium text-muted-foreground text-sm transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:transition-none md:h-9";

/**
 * The in-page sub-nav, as a floating dock: one rounded bar at the bottom
 * centre holding the product name and an anchor per rendered section. On
 * phones the name is dropped and the anchors scroll sideways inside the pill,
 * never the page. Plain anchors, no script.
 */
export function ProductSectionNav({
	productName,
	items,
}: {
	productName: string;
	items: readonly ProductSectionNavItem[];
}) {
	if (items.length < MIN_SECTION_NAV_ITEMS) {
		return null;
	}
	return (
		<nav
			aria-label="On this page"
			className={SECTION_NAV_DOCK_CLASS}
			data-testid="product-section-nav"
		>
			{/* The fill is the page colour pulled a step toward the text colour, so
			    the pill reads over white, tinted and near-black sections alike. It is
			    a little see-through with a backdrop blur, so the page shows softly
			    behind it while the links stay readable. */}
			<div className="pointer-events-auto flex max-w-full items-center gap-1 rounded-full bg-[color-mix(in_oklab,var(--foreground)_12%,var(--background))]/70 p-1.5 backdrop-blur-xl dark:bg-[color-mix(in_oklab,var(--foreground)_18%,var(--background))]/70">
				<span className="hidden max-w-56 shrink-0 truncate ps-3.5 pe-2 font-heading font-medium text-foreground text-sm md:inline">
					{productName}
				</span>
				<ul className="scroll-fade-x flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-full [--scroll-fade-size:1.5rem] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
					{items.map((item) => (
						<li className="shrink-0" key={item.id}>
							<a className={DOCK_LINK_CLASS} href={`#${item.id}`}>
								{item.label}
							</a>
						</li>
					))}
				</ul>
			</div>
		</nav>
	);
}
