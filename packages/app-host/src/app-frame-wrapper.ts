// The host-written wrapper document every srcdoc app frame is mounted in (RB-2).
//
// WHY: no policy inside an app document covers navigating that document's own
// frame. `location.href = "https://elsewhere/?d=..."` is checked by the browser
// against the `frame-src` of the document that EMBEDS the frame, and the desktop
// shell has to allow `http:` and `https:` frames for the URL panel. So an app
// could send what it had read in one navigation, and the `load` guard in
// `sandbox-frame-guard.ts` only reacts after that request has left.
//
// The wrapper puts a document the host wrote between the shell and the app:
//
//   shell page -> <iframe sandbox srcdoc=WRAPPER> -> <iframe sandbox srcdoc=APP>
//
// Its only policy is `frame-src about:`, so the browser refuses a navigation of
// the app frame to any network URL before a request is made. Nothing else is in
// the policy on purpose: an `about:srcdoc` child INHERITS its embedder's policy
// list, so every further directive here would also bind the app document.
//
// The wrapper carries no capability. Its script passes a window message on to
// the app only when it came from the host, and to the host only when it came
// from the app frame, and hands transferred ports through untouched, so the RPC
// port still joins host and app directly. A second `load` of the app frame (a
// document that replaced the app) ends the relay and blanks the wrapper itself,
// which is the second `load` the host's existing guard tears the bridge down on.

/** The wrapper's whole policy. Add nothing: the app document inherits it. */
export const APP_FRAME_WRAPPER_CSP = "frame-src about:";

/** The id of the one app frame inside the wrapper. */
export const APP_FRAME_ID = "ryu-app-frame";

/**
 * The wrapper's relay, host-authored and constant (no value is spliced in). It is
 * a script ELEMENT with listeners, never a handler attribute, because the desktop
 * shell policy the wrapper inherits has `script-src-attr 'none'`.
 */
export const APP_FRAME_RELAY_SCRIPT = `
(function () {
  var frame = document.getElementById("${APP_FRAME_ID}");
  var host = window.parent;
  var loads = 0;
  var closed = false;
  function relay(event) {
    var inner = frame.contentWindow;
    if (closed || !inner) return;
    var ports = event.ports && event.ports.length ? Array.prototype.slice.call(event.ports) : [];
    if (event.source === host) {
      var data = event.data;
      var tokens = data && data.kind === "ryu-plugin-theme" ? data.tokens : null;
      var scheme = tokens && typeof tokens === "object" ? tokens["--ryu-color-scheme"] : null;
      if (scheme === "dark" || scheme === "light") {
        document.documentElement.style.setProperty("color-scheme", scheme);
      }
      inner.postMessage(data, "*", ports);
    } else if (event.source === inner) {
      host.postMessage(event.data, "*", ports);
    }
  }
  function close() {
    closed = true;
    window.removeEventListener("message", relay);
    location.replace("about:blank");
  }
  frame.addEventListener("load", function () {
    loads += 1;
    if (loads > 1 && !closed) close();
  });
  window.addEventListener("message", relay);
})();
`;

const WRAPPER_STYLE =
	"html,body{height:100%;margin:0;overflow:hidden;background:transparent}" +
	"iframe{display:block;width:100%;height:100%;border:0}";

/** Encode a value for a double-quoted HTML attribute. */
export function escapeWrapperAttribute(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

const CACHE_LIMIT = 8;
const cache = new Map<string, { sandbox: string; wrapped: string }>();

function buildWrapper(appDocument: string, sandbox: string): string {
	return [
		"<!doctype html>",
		'<html><head><meta charset="utf-8">',
		`<meta http-equiv="Content-Security-Policy" content="${APP_FRAME_WRAPPER_CSP}">`,
		'<meta name="color-scheme" content="light dark">',
		`<style>${WRAPPER_STYLE}</style>`,
		"</head><body>",
		`<iframe id="${APP_FRAME_ID}" title="App content" width="100%" height="100%"`,
		` sandbox="${escapeWrapperAttribute(sandbox)}"`,
		` srcdoc="${escapeWrapperAttribute(appDocument)}"></iframe>`,
		`<script>${APP_FRAME_RELAY_SCRIPT}</script>`,
		"</body></html>",
	].join("");
}

/**
 * Wrap one app document for the srcdoc transport. `sandbox` is the string the
 * outer frame carries (`sandboxForCompanion`); the inner frame gets the same one,
 * and nested sandbox flags only add up, so the app gains nothing. Pure, and the
 * same inputs return the same string (a changed `srcdoc` attribute would reload
 * the frame), so recent results are kept and render can call it freely.
 */
export function wrapAppFrameDocument(
	appDocument: string,
	sandbox: string
): string {
	const hit = cache.get(appDocument);
	if (hit?.sandbox === sandbox) {
		return hit.wrapped;
	}
	const wrapped = buildWrapper(appDocument, sandbox);
	cache.delete(appDocument);
	cache.set(appDocument, { sandbox, wrapped });
	if (cache.size > CACHE_LIMIT) {
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) {
			cache.delete(oldest);
		}
	}
	return wrapped;
}
