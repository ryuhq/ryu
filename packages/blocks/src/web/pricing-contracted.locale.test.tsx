// An Enterprise cell of the pricing tables says its figure is set in each
// contract, and reads through the keyed `pricing.contractTerms` (ja
// 契約内容による, fr "Selon le contrat"). The bare catalog "Contracted" is the
// badge of a contracted data region (ja 契約済み, fr "Contractuelle").
import { expect, test } from "bun:test";
import { I18nProvider } from "@ryu/i18n/react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PricingComparisonTable } from "./pricing-comparison-table.tsx";
import { PricingFeesSection } from "./pricing-fees-section.tsx";

/** Stand-ins for the badge sense of the bare catalog row. */
const OVERLAYS = {
	fr: { Contracted: "Contractuelle" },
	ja: { Contracted: "契約済み" },
};

function render(locale: string, node: ReactNode): string {
	return renderToStaticMarkup(
		<I18nProvider
			autoLocalizeDom={false}
			initialLocale={locale}
			manageDocument={false}
			overlays={OVERLAYS}
		>
			{node}
		</I18nProvider>
	);
}

/** The text of the Enterprise row of the deposit fee table. */
function enterpriseFeeRow(locale: string): string {
	const markup = render(locale, <PricingFeesSection />);
	const start = markup.indexOf('data-fee-rate="enterprise"');
	return markup
		.slice(start, markup.indexOf("</tr>", start))
		.replaceAll(/<[^>]+>/gu, " ");
}

const comparison = (locale: string): string =>
	render(locale, <PricingComparisonTable audience="business" seats={5} />);

const count = (text: string, word: string): number =>
	text.split(word).length - 1;

test("the Japanese fee table says Enterprise follows the contract", () => {
	const row = enterpriseFeeRow("ja");
	expect(row).toContain("契約内容による");
	expect(row).not.toContain("契約済み");
});

test("the French fee table does not use the feminine badge word", () => {
	const row = enterpriseFeeRow("fr");
	expect(row).toContain("Selon le contrat");
	expect(row).not.toContain("Contractuelle");
});

test("every Enterprise cell of the plan comparison reads the same sense", () => {
	const english = count(comparison("en"), ">Contracted<");
	expect(english).toBeGreaterThan(0);
	const japanese = comparison("ja");
	expect(count(japanese, ">契約内容による<")).toBe(english);
	expect(japanese).not.toContain("契約済み");
	expect(japanese).not.toContain(">Contracted<");
});

test("English keeps Contracted", () => {
	expect(enterpriseFeeRow("en")).toMatch(/Enterprise\s+Contracted/u);
});
