import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { OnboardingWorkspacePreview } from "./onboarding-preview.tsx";

const WINDOW_TAG = /<div[^>]*data-slot="onboarding-preview-window"[^>]*>/;
const AGENT_TAG = /<span[^>]*data-slot="onboarding-preview-agent"[^>]*>/;
const HEADING_TAG = /<p[^>]*data-slot="onboarding-preview-heading"[^>]*>/;
const AGENT_MIKA = /data-slot="onboarding-preview-agent"[^>]*>Mika</;
const HEADING_MIKA = /data-slot="onboarding-preview-heading"[^>]*>Mika</;
const COMPOSER_MIKA =
	/data-slot="onboarding-preview-composer"[^>]*>Message Mika…</;
const INERT = /\sinert(=""|\s|>)/;
const FIGURE_TAG = /<figure[^>]*>/;
const CAPTION = /<figcaption[^>]*>Preview<\/figcaption>/;

test("the preview shows the agent's name in the sidebar, the chat and the composer", () => {
	const html = renderToStaticMarkup(
		<OnboardingWorkspacePreview agentName="Mika" />
	);

	expect(html).toMatch(AGENT_MIKA);
	expect(html).toMatch(HEADING_MIKA);
	expect(html).toMatch(COMPOSER_MIKA);
	expect(html).toContain("What should we work on?");
});

test("the agent's name is user content the page localizer leaves as typed", () => {
	const html = renderToStaticMarkup(
		<OnboardingWorkspacePreview agentName="Settings" />
	);

	const agent = html.match(AGENT_TAG)?.[0] ?? "";
	const heading = html.match(HEADING_TAG)?.[0] ?? "";
	expect(agent).toContain('data-ryu-i18n="off"');
	expect(heading).toContain('data-ryu-i18n="off"');
});

test("the preview window is inert and hidden from assistive technology", () => {
	const html = renderToStaticMarkup(
		<OnboardingWorkspacePreview agentName="Mika" />
	);

	const tag = html.match(WINDOW_TAG)?.[0] ?? "";
	expect(tag).toMatch(INERT);
	expect(tag).toContain('aria-hidden="true"');
	expect(tag).toContain("pointer-events-none");
	// The figure stays named by its caption, outside the hidden window, so the
	// pane is not an unlabelled hole. One name only: no `aria-label` beside it.
	expect(html).toMatch(CAPTION);
	expect(html.match(FIGURE_TAG)?.[0] ?? "").not.toContain("aria-label");
	expect(html.indexOf("<figcaption")).toBeLessThan(
		html.indexOf('data-slot="onboarding-preview-window"')
	);
});

test("the preview is built on the real window, without the sample account or sample sections", () => {
	const html = renderToStaticMarkup(
		<OnboardingWorkspacePreview agentName="Mika" />
	);

	expect(html).toContain('data-slot="sidebar"');
	expect(html).toContain("New chat");
	expect(html).toContain("Agents");
	expect(html).not.toContain("Jia Wei");
	expect(html).not.toContain("Pro plan");
	expect(html).not.toContain("Research Squad");
	expect(html).not.toContain("Claude Code");
});

test("a custom avatar is drawn in the sidebar row and in the chat", () => {
	const sizes: number[] = [];
	const html = renderToStaticMarkup(
		<OnboardingWorkspacePreview
			agentName="Mika"
			renderAvatar={(size) => {
				sizes.push(size);
				return <span data-testid={`avatar-${size}`} />;
			}}
		/>
	);

	expect(sizes.sort((a, b) => a - b)).toEqual([16, 48]);
	expect(html).toContain('data-testid="avatar-16"');
	expect(html).toContain('data-testid="avatar-48"');
});

test("the node's own name replaces the sample name in the selector pill", () => {
	const named = renderToStaticMarkup(
		<OnboardingWorkspacePreview agentName="Mika" nodeLabel="Studio Mac" />
	);
	const sample = renderToStaticMarkup(
		<OnboardingWorkspacePreview agentName="Mika" />
	);

	expect(named).toContain("Studio Mac");
	expect(named).not.toContain("Your computer");
	expect(sample).toContain("Your computer");
});
