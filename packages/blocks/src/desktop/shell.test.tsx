import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DesktopShell } from "./shell.tsx";

test("Bot mode renders agents with inline threads and no Sessions toggle", () => {
	const html = renderToStaticMarkup(
		<DesktopShell sidebarMode="bot">
			<div>Transcript</div>
		</DesktopShell>
	);

	expect(html).toContain('data-testid="hero-bot-mode-sidebar"');
	expect(html).toContain("Agents");
	expect(html).not.toContain("hero-bot-mode-sessions-tab");
	expect(html).toContain("Threads");
	expect(html).toContain("Refactor the auth flow");
	expect(html).toContain("SSE fix follow-up");
	expect(html).toContain("Follow-up draft is ready");
	expect(html).toContain("Reviewed the launch checklist");
});

test("default shell keeps the existing stacked sections", () => {
	const html = renderToStaticMarkup(
		<DesktopShell>
			<div>Transcript</div>
		</DesktopShell>
	);

	expect(html).toContain("Teams");
	expect(html).toContain("Spaces");
	expect(html).toContain("Chats");
	expect(html).not.toContain('data-testid="hero-bot-mode-sidebar"');
});

test("trust mode keeps the landing showcase focused on existing AI tools", () => {
	const html = renderToStaticMarkup(
		<DesktopShell sidebarMode="trust">
			<div>Transcript</div>
		</DesktopShell>
	);

	expect(html).toContain('data-testid="hero-trust-mode-sidebar"');
	expect(html).toContain("ChatGPT");
	expect(html).toContain("Claude");
	expect(html).toContain("History");
	expect(html).not.toContain("Agents");
	expect(html).not.toContain("Sessions");
});

test("the sample account row and node name stay unless a caller replaces them", () => {
	const sample = renderToStaticMarkup(
		<DesktopShell>
			<div>Transcript</div>
		</DesktopShell>
	);
	const custom = renderToStaticMarkup(
		<DesktopShell footer={<div>Signed out</div>} nodeLabel="Studio Mac">
			<div>Transcript</div>
		</DesktopShell>
	);
	const bare = renderToStaticMarkup(
		<DesktopShell footer={null}>
			<div>Transcript</div>
		</DesktopShell>
	);

	expect(sample).toContain("Jia Wei");
	expect(sample).toContain("Your computer");
	expect(custom).toContain("Signed out");
	expect(custom).not.toContain("Jia Wei");
	expect(custom).toContain('data-ryu-i18n="off">Studio Mac<');
	expect(custom).not.toContain("Your computer");
	expect(bare).not.toContain("Jia Wei");
	expect(bare).not.toContain('data-slot="sidebar-footer"');
});
