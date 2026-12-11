// Title-bar auto-hide flag shared with chrome that lives outside the React
// title bar. The Windows/Linux caption buttons (window-caption-buttons.tsx) are
// a fixed sibling of the shell, so they read this document class to tuck away
// with the bar.
//
// tauri-plugin-decorum stays loaded on Windows/Linux for its snap-layout
// command, and still injects an empty `[data-tauri-decorum-tb]` strip; index.css
// hides that strip, so it can never cover the title bar.

export const TITLEBAR_HIDDEN_CLASS = "ryu-titlebar-hidden";

/** Toggle the document flag that tucks the caption buttons with the title bar. */
export function setTitlebarHidden(hidden: boolean): void {
	document.documentElement.classList.toggle(TITLEBAR_HIDDEN_CLASS, hidden);
}
