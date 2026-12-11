import { expect, test } from "bun:test";
import {
	isKatexStylesheet,
	katexWoff2Only,
	keepWoff2Sources,
} from "./vite-katex-woff2.ts";

// The two shapes KaTeX has shipped: 0.16 (pinned by @platejs/math) and 0.18,
// which adds `font-display`.
const KATEX_016 =
	'@font-face{font-family:KaTeX_AMS;font-style:normal;font-weight:400;src:url(fonts/KaTeX_AMS-Regular.woff2) format("woff2"),url(fonts/KaTeX_AMS-Regular.woff) format("woff"),url(fonts/KaTeX_AMS-Regular.ttf) format("truetype")}@font-face{font-family:KaTeX_Main;font-style:italic;font-weight:400;src:url(fonts/KaTeX_Main-Italic.woff2) format("woff2"),url(fonts/KaTeX_Main-Italic.woff) format("woff"),url(fonts/KaTeX_Main-Italic.ttf) format("truetype")}.katex{font:normal 1.21em KaTeX_Main,Times New Roman,serif}';
const KATEX_018 =
	'@font-face{font-display:block;font-family:KaTeX_AMS;font-style:normal;font-weight:400;src:url(fonts/KaTeX_AMS-Regular.woff2) format("woff2"),url(fonts/KaTeX_AMS-Regular.woff) format("woff"),url(fonts/KaTeX_AMS-Regular.ttf) format("truetype")}';

test("each font face keeps its woff2 source and loses woff and ttf", () => {
	expect(keepWoff2Sources(KATEX_016)).toBe(
		'@font-face{font-family:KaTeX_AMS;font-style:normal;font-weight:400;src:url(fonts/KaTeX_AMS-Regular.woff2) format("woff2")}@font-face{font-family:KaTeX_Main;font-style:italic;font-weight:400;src:url(fonts/KaTeX_Main-Italic.woff2) format("woff2")}.katex{font:normal 1.21em KaTeX_Main,Times New Roman,serif}'
	);
	expect(keepWoff2Sources(KATEX_018)).toBe(
		'@font-face{font-display:block;font-family:KaTeX_AMS;font-style:normal;font-weight:400;src:url(fonts/KaTeX_AMS-Regular.woff2) format("woff2")}'
	);
});

test("the unminified stylesheet is handled too", () => {
	const css = [
		"@font-face {",
		"  font-family: KaTeX_AMS;",
		"  src: url(fonts/KaTeX_AMS-Regular.woff2) format('woff2'),",
		"    url(fonts/KaTeX_AMS-Regular.woff) format('woff'),",
		"    url(fonts/KaTeX_AMS-Regular.ttf) format('truetype');",
		"}",
	].join("\n");
	const result = keepWoff2Sources(css);
	expect(result).toContain("KaTeX_AMS-Regular.woff2) format('woff2');");
	expect(result).not.toContain(".woff)");
	expect(result).not.toContain(".ttf)");
});

test("a source list without woff2, with woff2 only, or with a data URL is left alone", () => {
	const noWoff2 =
		'@font-face{font-family:Old;src:url(a.woff) format("woff"),url(a.ttf) format("truetype")}';
	const onlyWoff2 =
		'@font-face{font-family:New;src:url(a.woff2) format("woff2")}';
	const inlined =
		'@font-face{font-family:Inline;src:url(data:font/woff2;base64,AAAA) format("woff2"),url(a.woff) format("woff")}';
	expect(keepWoff2Sources(noWoff2)).toBe(noWoff2);
	expect(keepWoff2Sources(onlyWoff2)).toBe(onlyWoff2);
	expect(keepWoff2Sources(inlined)).toBe(inlined);
});

test("only the KaTeX stylesheet is matched, on either path style and with a query", () => {
	expect(
		isKatexStylesheet(
			"D:/repo/node_modules/.bun/katex@0.16.22/node_modules/katex/dist/katex.min.css"
		)
	).toBe(true);
	expect(isKatexStylesheet("/repo/node_modules/katex/dist/katex.css")).toBe(
		true
	);
	expect(
		isKatexStylesheet(
			"C:\\repo\\node_modules\\katex\\dist\\katex.min.css?direct"
		)
	).toBe(true);
	expect(isKatexStylesheet("/repo/apps/desktop/src/index.css")).toBe(false);
	expect(isKatexStylesheet("/repo/node_modules/katex/dist/katex.mjs")).toBe(
		false
	);
	expect(
		isKatexStylesheet("/repo/node_modules/not-katex/dist/katex.min.css")
	).toBe(false);
});

test("the plugin runs before Vite's CSS step, on builds only", () => {
	const plugin = katexWoff2Only();
	expect(plugin.name).toBe("ryu-katex-woff2-only");
	expect(plugin.enforce).toBe("pre");
	expect(plugin.apply).toBe("build");
});
