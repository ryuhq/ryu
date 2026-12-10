// The wrapper document of RB-2: its policy, the inner frame's sandbox, the
// escaping of everything an app controls, and the relay script (run against
// plain fakes, no DOM).

import { describe, expect, test } from "bun:test";
import {
	APP_FRAME_ID,
	APP_FRAME_RELAY_SCRIPT,
	APP_FRAME_WRAPPER_CSP,
	escapeWrapperAttribute,
	wrapAppFrameDocument,
} from "./app-frame-wrapper.ts";
import { sandboxForCompanion } from "./extension-host-handshake.ts";

const APP = "<!doctype html><title>app</title><p>hello</p>";
const LOCKED_APP =
	'<!doctype html><meta http-equiv="Content-Security-Policy" ' +
	"content=\"default-src 'none'; connect-src 'none'; form-action 'none'\">";

function attribute(html: string, name: string): string {
	const value = html.match(new RegExp(` ${name}="([^"]*)"`))?.[1];
	if (value === undefined) {
		throw new Error(`the wrapper has no ${name} attribute`);
	}
	return value
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&amp;/g, "&");
}

function count(html: string, needle: string): number {
	return html.split(needle).length - 1;
}

interface Posted {
	data: unknown;
	ports: readonly unknown[];
}

interface RelayEvent {
	data: unknown;
	ports?: readonly unknown[];
	source: unknown;
}

function runRelay() {
	const toHost: Posted[] = [];
	const toApp: Posted[] = [];
	const replaced: string[] = [];
	const style = new Map<string, string>();
	const frameLoads: Array<() => void> = [];
	const listeners = new Set<(event: RelayEvent) => void>();
	const host = {
		postMessage: (data: unknown, _origin: string, ports: unknown[] = []) => {
			toHost.push({ data, ports });
		},
	};
	const app = {
		postMessage: (data: unknown, _origin: string, ports: unknown[] = []) => {
			toApp.push({ data, ports });
		},
	};
	const frame = {
		addEventListener: (_type: string, listener: () => void) => {
			frameLoads.push(listener);
		},
		contentWindow: app,
	};
	const fakeWindow = {
		addEventListener: (
			_type: string,
			listener: (event: RelayEvent) => void
		) => {
			listeners.add(listener);
		},
		parent: host,
		removeEventListener: (
			_type: string,
			listener: (event: RelayEvent) => void
		) => {
			listeners.delete(listener);
		},
	};
	const fakeDocument = {
		documentElement: {
			style: {
				setProperty: (name: string, value: string) => {
					style.set(name, value);
				},
			},
		},
		getElementById: (id: string) => (id === APP_FRAME_ID ? frame : null),
	};
	const fakeLocation = {
		replace: (url: string) => {
			replaced.push(url);
		},
	};
	new Function("window", "document", "location", APP_FRAME_RELAY_SCRIPT)(
		fakeWindow,
		fakeDocument,
		fakeLocation
	);
	return {
		app,
		emit: (event: RelayEvent) => {
			for (const listener of [...listeners]) {
				listener(event);
			}
		},
		host,
		loadAppFrame: () => {
			for (const listener of frameLoads) {
				listener();
			}
		},
		replaced,
		style,
		toApp,
		toHost,
	};
}

describe("app frame wrapper document", () => {
	test("its policy lets frames load about: and nothing else", () => {
		expect(APP_FRAME_WRAPPER_CSP).toBe("frame-src about:");
		const html = wrapAppFrameDocument(APP, "allow-scripts");
		expect(count(html, "Content-Security-Policy")).toBe(1);
		expect(html).toContain(
			`<meta http-equiv="Content-Security-Policy" content="${APP_FRAME_WRAPPER_CSP}">`
		);
		for (const open of ["http:", "https:", "data:", "blob:", "*", "'self'"]) {
			expect(APP_FRAME_WRAPPER_CSP.split(/\s+/)).not.toContain(open);
		}
	});

	test("the policy stands before the app frame and the relay script", () => {
		const html = wrapAppFrameDocument(APP, "allow-scripts");
		const policyAt = html.indexOf("Content-Security-Policy");
		expect(policyAt).toBeGreaterThan(0);
		expect(html.indexOf("<iframe")).toBeGreaterThan(policyAt);
		expect(html.indexOf("<script>")).toBeGreaterThan(html.indexOf("<iframe"));
	});

	test("the inner frame carries the sandbox it was given, unchanged", () => {
		const sandboxes = [
			sandboxForCompanion({ srcdoc: APP }),
			sandboxForCompanion({ allowDownloads: true, srcdoc: APP }),
			sandboxForCompanion({ allowForms: true, srcdoc: LOCKED_APP }),
		];
		expect(sandboxes).toEqual([
			"allow-scripts",
			"allow-scripts allow-downloads",
			"allow-scripts allow-forms",
		]);
		for (const sandbox of sandboxes) {
			const html = wrapAppFrameDocument(APP, sandbox);
			expect(attribute(html, "sandbox")).toBe(sandbox);
			expect(html).not.toContain("allow-same-origin");
			expect(html).not.toContain("allow-top-navigation");
			expect(html).not.toContain("allow-popups");
		}
	});

	test("the app document arrives whole in the inner srcdoc", () => {
		const app = `${LOCKED_APP}<script>if (1 < 2 && "a" > "") { run("x"); }</script>&amp;&quot;`;
		const html = wrapAppFrameDocument(app, "allow-scripts");
		expect(attribute(html, "srcdoc")).toBe(app);
	});

	test("nothing an app controls reaches the wrapper's markup unescaped", () => {
		const hostile =
			'"></iframe><script>window.parent.postMessage("out","*")</script>' +
			'<iframe src="https://example.invalid/" onload="x()">' +
			'<meta http-equiv="Content-Security-Policy" content="frame-src *">';
		const html = wrapAppFrameDocument(hostile, "allow-scripts");
		expect(count(html, "<iframe")).toBe(1);
		expect(count(html, "<script")).toBe(1);
		expect(count(html, "</script>")).toBe(1);
		expect(count(html, "<meta http-equiv")).toBe(1);
		expect(html).not.toContain('src="https://example.invalid/"');
		expect(html).not.toMatch(/\son[a-z]+="/);
		expect(attribute(html, "srcdoc")).toBe(hostile);
	});

	test("a hostile sandbox string cannot leave its attribute", () => {
		const html = wrapAppFrameDocument(APP, 'allow-scripts" srcdoc="<p>x</p>');
		expect(count(html, ' srcdoc="')).toBe(1);
		expect(attribute(html, "sandbox")).toBe('allow-scripts" srcdoc="<p>x</p>');
		expect(escapeWrapperAttribute('&"<>')).toBe("&amp;&quot;&lt;&gt;");
	});

	test("the wrapper uses a script element and no handler attribute", () => {
		const html = wrapAppFrameDocument(APP, "allow-scripts");
		expect(html).toContain(`<script>${APP_FRAME_RELAY_SCRIPT}</script>`);
		expect(html).not.toMatch(/\son[a-z]+=/);
		expect(APP_FRAME_RELAY_SCRIPT).not.toContain("</script");
	});

	test("the same inputs return the same string", () => {
		const first = wrapAppFrameDocument(APP, "allow-scripts");
		expect(wrapAppFrameDocument(APP, "allow-scripts")).toBe(first);
		const downloads = wrapAppFrameDocument(
			APP,
			"allow-scripts allow-downloads"
		);
		expect(downloads).not.toBe(first);
		expect(wrapAppFrameDocument(APP, "allow-scripts")).toBe(first);
		for (let index = 0; index < 20; index += 1) {
			wrapAppFrameDocument(`${APP}<!-- ${index} -->`, "allow-scripts");
		}
		expect(wrapAppFrameDocument(APP, "allow-scripts")).toBe(first);
	});
});

describe("app frame wrapper relay", () => {
	test("a host message goes to the app with its ports", () => {
		const relay = runRelay();
		const port = { name: "port2" };
		relay.emit({
			data: { kind: "ryu-plugin-host-port", nonce: "n" },
			ports: [port],
			source: relay.host,
		});
		expect(relay.toApp).toEqual([
			{ data: { kind: "ryu-plugin-host-port", nonce: "n" }, ports: [port] },
		]);
		expect(relay.toHost).toEqual([]);
	});

	test("an app message goes to the host", () => {
		const relay = runRelay();
		relay.emit({
			data: { kind: "ryu-plugin-ready", nonce: "n" },
			source: relay.app,
		});
		expect(relay.toHost).toEqual([
			{ data: { kind: "ryu-plugin-ready", nonce: "n" }, ports: [] },
		]);
		expect(relay.toApp).toEqual([]);
	});

	test("a message from any other window is dropped", () => {
		const relay = runRelay();
		const stranger = { postMessage: () => undefined };
		relay.emit({
			data: { kind: "ryu-plugin-ready", nonce: "n" },
			source: stranger,
		});
		relay.emit({ data: { kind: "ryu-plugin-theme" }, source: null });
		expect(relay.toHost).toEqual([]);
		expect(relay.toApp).toEqual([]);
	});

	test("a theme message from the host sets the wrapper's color scheme", () => {
		const relay = runRelay();
		const theme = {
			kind: "ryu-plugin-theme",
			nonce: "n",
			tokens: { "--ryu-color-scheme": "dark" },
		};
		relay.emit({ data: theme, source: relay.host });
		expect(relay.style.get("color-scheme")).toBe("dark");
		expect(relay.toApp).toEqual([{ data: theme, ports: [] }]);
		relay.emit({
			data: { ...theme, tokens: { "--ryu-color-scheme": "url(x)" } },
			source: relay.host,
		});
		expect(relay.style.get("color-scheme")).toBe("dark");
	});

	test("the app cannot set the wrapper's color scheme", () => {
		const relay = runRelay();
		relay.emit({
			data: {
				kind: "ryu-plugin-theme",
				tokens: { "--ryu-color-scheme": "dark" },
			},
			source: relay.app,
		});
		expect(relay.style.size).toBe(0);
	});

	test("the app frame's first load changes nothing", () => {
		const relay = runRelay();
		relay.loadAppFrame();
		relay.emit({ data: { kind: "ryu-plugin-ready" }, source: relay.app });
		expect(relay.replaced).toEqual([]);
		expect(relay.toHost).toHaveLength(1);
	});

	test("a second load of the app frame ends the relay and blanks the wrapper", () => {
		const relay = runRelay();
		relay.loadAppFrame();
		relay.loadAppFrame();
		expect(relay.replaced).toEqual(["about:blank"]);
		relay.emit({ data: { kind: "ryu-plugin-ready" }, source: relay.app });
		relay.emit({ data: { kind: "ryu-plugin-host-port" }, source: relay.host });
		expect(relay.toHost).toEqual([]);
		expect(relay.toApp).toEqual([]);
		relay.loadAppFrame();
		expect(relay.replaced).toEqual(["about:blank"]);
	});
});
