import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ProductRealmSelector } from "./product-realm-selector.tsx";

/** One card's markup, from its opening tag to its link. */
function cardHtml(html: string, id: string) {
	const start = html.lastIndexOf(
		"<article",
		html.indexOf(`data-testid="product-card-${id}"`)
	);
	return html.slice(start, html.indexOf(`data-testid="realm-card-${id}"`));
}

test("a card with a mockup shows it first and keeps its drawing for hover", () => {
	const html = renderToStaticMarkup(
		<ProductRealmSelector
			hiddenProductIds={[]}
			renderMockup={(id) =>
				id === "bot" ? <div data-fake-mockup="bot">Bot UI</div> : null
			}
		/>
	);
	const bot = cardHtml(html, "bot");

	expect(bot).toContain("data-has-mockup");
	expect(bot).toContain('data-testid="realm-mockup-bot"');
	expect(bot).toContain('data-fake-mockup="bot"');
	// The Anatomy drawing stays in the card, behind the mockup until hover.
	expect(bot).toContain('data-testid="realm-visual-bot"');
	expect(bot.indexOf("realm-mockup-bot")).toBeLessThan(
		bot.indexOf("realm-visual-bot")
	);
});

test("a card without a mockup keeps its drawing as its only face", () => {
	const html = renderToStaticMarkup(
		<ProductRealmSelector hiddenProductIds={[]} renderMockup={() => null} />
	);
	const gateway = cardHtml(html, "gateway");

	expect(gateway).not.toContain("data-has-mockup");
	expect(gateway).not.toContain("realm-mockup-");
	expect(gateway).toContain('data-testid="realm-visual-gateway"');
});
