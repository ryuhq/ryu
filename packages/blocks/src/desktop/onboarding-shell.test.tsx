import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { OnboardingShell } from "./onboarding-shell.tsx";

const PREVIEW_FRAME =
	/<div class="([^"]*)" data-slot="onboarding-with-preview"/;
const PREVIEW_PANE =
	/<aside class="([^"]*)" data-slot="onboarding-preview-pane"/;
const BARE_GRID = /(^| )grid( |$)/;

function headerMarkup(layout: "stacked" | "split") {
	const html = renderToStaticMarkup(
		<OnboardingShell
			layout={layout}
			subtitle="Pick how your agent should sound"
			title="Choose a voice"
		/>
	);
	const subtitle = html.match(/<p class="([^"]*)"[^>]*>Pick how/)?.[1] ?? "";
	const heading = html.match(/<h1 class="([^"]*)"/)?.[1] ?? "";
	const frame = html.match(/<div class="([^"]*)"[^>]*><h1/)?.[1] ?? "";
	return { frame, heading, subtitle };
}

test("the onboarding subtitle is full size, matching the title", () => {
	const { heading, subtitle } = headerMarkup("stacked");
	expect(heading).toContain("text-xl");
	expect(heading).toContain("font-medium");
	expect(subtitle).toContain("text-xl");
	expect(subtitle).toContain("font-medium");
	expect(subtitle).not.toContain("--text-detail");
});

test("the onboarding header is capped to a readable width", () => {
	const { frame } = headerMarkup("stacked");
	expect(frame).toContain("max-w-md");
	expect(frame).toContain("mx-auto");
});

test("the split layout grows both header lines together", () => {
	const { heading, subtitle } = headerMarkup("split");
	expect(heading).toContain("lg:text-2xl");
	expect(subtitle).toContain("lg:text-2xl");
});

test("only the split layout centers its content without the action row", async () => {
	const { default: styles } = await import("./onboarding.module.css");
	const render = (layout: "stacked" | "split") =>
		renderToStaticMarkup(
			<OnboardingShell layout={layout} title="Set up">
				<p>Content</p>
			</OnboardingShell>
		);
	expect(styles.splitColumn).toBeTruthy();
	expect(render("split")).toContain(styles.splitColumn);
	expect(render("stacked")).not.toContain(styles.splitColumn);
});

test("a step without a preview renders the same frame as before", () => {
	const plain = renderToStaticMarkup(
		<OnboardingShell title="Set up">
			<p>Content</p>
		</OnboardingShell>
	);

	expect(plain).not.toContain("onboarding-with-preview");
	expect(plain).not.toContain("onboarding-preview-pane");
	expect(plain.startsWith('<div class="scroll-fade h-full w-full')).toBe(true);
});

test("a preview takes its own pane on a wide window and is hidden on a narrow one", () => {
	const html = renderToStaticMarkup(
		<OnboardingShell preview={<p>Workspace</p>} title="Set up">
			<p>Content</p>
		</OnboardingShell>
	);
	const frame = html.match(PREVIEW_FRAME)?.[1] ?? "";
	const pane = html.match(PREVIEW_PANE)?.[1] ?? "";

	expect(frame).toContain("lg:grid");
	expect(frame).not.toMatch(BARE_GRID);
	expect(pane).toContain("hidden");
	expect(pane).toContain("lg:flex");
	expect(html).toContain("<p>Workspace</p>");
	// The step comes first in the document, so reading and tab order start there.
	expect(html.indexOf("<p>Content</p>")).toBeLessThan(
		html.indexOf("<p>Workspace</p>")
	);
});

test("a step with a preview keeps the stacked frame even when asked to split", async () => {
	const { default: styles } = await import("./onboarding.module.css");
	const html = renderToStaticMarkup(
		<OnboardingShell layout="split" preview={<p>Workspace</p>} title="Set up">
			<p>Content</p>
		</OnboardingShell>
	);

	expect(html).not.toContain(styles.splitColumn);
	expect(html).not.toContain("lg:text-start");
});
