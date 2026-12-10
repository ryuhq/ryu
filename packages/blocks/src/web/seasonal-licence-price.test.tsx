// The Desktop licence price surfaces from Black Friday to Cyber Monday: the
// seasonal price with the launch price struck through after mount, the launch
// price on the server and on every other day.

import { afterAll, afterEach, expect, setSystemTime, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import { useSeasonalPromo } from "./use-seasonal-promo.ts";

const ownsDom = typeof document === "undefined";
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const { LifetimePlanCard } = await import("./pricing-license-cards.tsx");
const { PricingComparisonTable } = await import(
	"./pricing-comparison-table.tsx"
);

let mounted: { container: HTMLElement; root: Root } | undefined;
afterEach(async () => {
	setSystemTime();
	if (mounted) {
		const { container, root } = mounted;
		await act(async () => {
			root.unmount();
		});
		container.remove();
		mounted = undefined;
	}
});
afterAll(async () => {
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

/** Pin the clock to local midday, so no time zone moves the day. */
const pinLocalDay = (year: number, month: number, day: number) =>
	setSystemTime(new Date(year, month - 1, day, 12));

async function mount(node: ReactNode): Promise<HTMLElement> {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => {
		root.render(node);
	});
	mounted = { container, root };
	return container;
}

const tickerLabel = (container: HTMLElement) =>
	container
		.querySelector('[data-testid="lifetime-price"] [aria-label]')
		?.getAttribute("aria-label");

test("the server renders the launch price even on Black Friday", () => {
	pinLocalDay(2026, 11, 27);
	const html = renderToStaticMarkup(createElement(LifetimePlanCard));
	expect(html).toContain('aria-label="$129"');
	expect(html).toContain("Launch price with 36% savings");
	expect(html).not.toContain("90.30");
});

for (const [label, month, day, season] of [
	["Black Friday", 11, 27, "black-friday"],
	["Black Friday Sunday", 11, 29, "black-friday"],
	["Cyber Monday", 11, 30, "cyber-monday"],
] as const) {
	test(`the licence card shows 90.30 with 129 struck through on ${label}`, async () => {
		pinLocalDay(2026, month, day);
		const container = await mount(createElement(LifetimePlanCard));
		const price = container.querySelector('[data-testid="lifetime-price"]');
		expect(price?.getAttribute("data-season")).toBe(season);
		expect(tickerLabel(container)).toBe("$90.30");
		expect(price?.querySelector(".line-through")?.textContent).toBe("$129");
		expect(container.textContent).toContain(
			season === "black-friday" ? "Black Friday price" : "Cyber Monday price"
		);
	});
}

for (const [label, month, day] of [
	["the Thursday before", 11, 26],
	["the Tuesday after", 12, 1],
] as const) {
	test(`the licence card keeps the launch price on ${label}`, async () => {
		pinLocalDay(2026, month, day);
		const container = await mount(createElement(LifetimePlanCard));
		expect(tickerLabel(container)).toBe("$129");
		expect(
			container.querySelector('[data-testid="lifetime-price"] .line-through')
				?.textContent
		).toBe("$200");
		expect(container.textContent).toContain("Launch price with 36% savings");
	});
}

const tableOptions = { audience: "individual" } as const;

test("the comparison table strikes the launch price in its days only", async () => {
	pinLocalDay(2026, 11, 30);
	const inSeason = await mount(
		createElement(PricingComparisonTable, tableOptions)
	);
	const cells = inSeason.querySelectorAll(
		'[data-testid="seasonal-licence-price"]'
	);
	expect(cells.length).toBeGreaterThan(0);
	for (const cell of cells) {
		expect(cell.getAttribute("data-season")).toBe("cyber-monday");
		expect(cell.textContent).toContain("$90.30 once");
		expect(cell.querySelector("s")?.textContent).toBe("$129");
	}
	await act(async () => {
		mounted?.root.unmount();
	});
	mounted?.container.remove();
	mounted = undefined;

	pinLocalDay(2026, 12, 1);
	const after = await mount(
		createElement(PricingComparisonTable, tableOptions)
	);
	expect(
		after.querySelector('[data-testid="seasonal-licence-price"]')
	).toBeNull();
	expect(after.textContent).toContain("$129 once");
});

function SeasonProbe({ now }: { now: () => Date }) {
	const season = useSeasonalPromo(now);
	return <output data-testid="season">{season?.code ?? "none"}</output>;
}

test("useSeasonalPromo is null on the server and the local day's deal after mount", async () => {
	const friday = () => new Date(2026, 10, 27, 12);
	expect(
		renderToStaticMarkup(createElement(SeasonProbe, { now: friday }))
	).toContain(">none<");
	const container = await mount(createElement(SeasonProbe, { now: friday }));
	expect(container.textContent).toBe("BF30");
});
