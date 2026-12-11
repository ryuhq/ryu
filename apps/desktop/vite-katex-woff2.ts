import type { Plugin } from "vite";

// KaTeX's stylesheet (pulled in by @platejs/math for the equation node) names
// every font three times: woff2, woff and ttf. Vite emits each file a
// stylesheet names, and Tauri embeds all of `dist` in the executable, so the
// 40 woff and ttf files (about 0.8 MB) ship in every installer and update.
// The webviews this app runs in (WebView2, WKWebView, WebKitGTK) all read
// woff2, and a browser takes the first source it supports, so the other two
// are never requested. Dropping them from the stylesheet before Vite's CSS
// step keeps them out of the build.

const KATEX_STYLESHEET =
	/[\\/]katex[\\/]dist[\\/]katex(?:\.min)?\.css(?:\?.*)?$/;
const FONT_SOURCES = /src:([^;}]+)/g;
const WOFF2_FORMAT = /format\(\s*["']?woff2["']?\s*\)/;

/**
 * Keep only the woff2 entry of each `src` list. A list with no woff2 entry,
 * or one that inlines a font as a data URL (its commas are not separators),
 * is returned as it was.
 */
export function keepWoff2Sources(css: string): string {
	return css.replace(FONT_SOURCES, (declaration: string, value: string) => {
		if (value.includes("data:")) {
			return declaration;
		}
		const sources = value.split(",");
		const woff2 = sources.filter((source) => WOFF2_FORMAT.test(source));
		if (woff2.length === 0 || woff2.length === sources.length) {
			return declaration;
		}
		return `src:${woff2.join(",")}`;
	});
}

/** True for the KaTeX stylesheet's module id, with or without a query. */
export function isKatexStylesheet(id: string): boolean {
	return KATEX_STYLESHEET.test(id);
}

export function katexWoff2Only(): Plugin {
	return {
		name: "ryu-katex-woff2-only",
		apply: "build",
		enforce: "pre",
		transform(code, id) {
			if (!isKatexStylesheet(id)) {
				return null;
			}
			const next = keepWoff2Sources(code);
			return next === code ? null : { code: next, map: null };
		},
	};
}
