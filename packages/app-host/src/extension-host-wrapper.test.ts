// ExtensionHost with the RB-2 wrapper between it and the app: the real bridge
// effect (React hooks stubbed, no DOM) on one side, the real relay script of the
// wrapper in the middle, a fake app window on the other. The handshake has to
// complete through the wrapper, and a window that is not the wrapped app has to
// stay refused on both sides of it.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import * as realReact from "react";
import {
	APP_FRAME_ID,
	APP_FRAME_RELAY_SCRIPT,
	wrapAppFrameDocument,
} from "./app-frame-wrapper.ts";
import type { ExtensionFrameMessage } from "./extension-host-handshake.ts";
import { sandboxForCompanion } from "./extension-host-handshake.ts";
import type { HostServices } from "./rpc.ts";
import {
	LIVENESS_ACK_KIND,
	LIVENESS_PROBE_KIND,
} from "./sandbox-liveness-gate.ts";

type Effect = () => (() => void) | undefined;
type Ports = readonly MessagePort[];

interface Posted {
	message: Record<string, unknown>;
	ports: Ports;
}

interface WindowEvent {
	data: unknown;
	ports: Ports;
	source: unknown;
}

const effects: Effect[] = [];
const iframeRef: { current: unknown } = { current: null };
let refCalls = 0;

mock.module("react", () => ({
	...realReact,
	useEffect: (effect: Effect) => {
		effects.push(effect);
	},
	useLayoutEffect: (effect: Effect) => {
		effects.push(effect);
	},
	useRef: (initial: unknown) => {
		refCalls += 1;
		return refCalls === 1 ? iframeRef : { current: initial };
	},
}));

// A query suffix gives this file its own ExtensionHost instance, evaluated
// against the stub above (see extension-host-srcdoc-navigation.test.ts).
const extensionHostModule: string = "./ExtensionHost.tsx?wrapper";
const { ExtensionHost } = (await import(
	extensionHostModule
)) as typeof import("./ExtensionHost.tsx");

const SRCDOC = "<!doctype html><title>companion</title>";
const NONCE = "nonce-1";
const SANDBOX = sandboxForCompanion({ srcdoc: SRCDOC });
const READY = { kind: "ryu-plugin-ready", nonce: NONCE };

/** One side's `message` listeners. */
class Listeners {
	readonly all = new Set<(event: WindowEvent) => void>();
	addEventListener(_type: string, listener: (event: WindowEvent) => void) {
		this.all.add(listener);
	}
	removeEventListener(_type: string, listener: (event: WindowEvent) => void) {
		this.all.delete(listener);
	}
	emit(data: unknown, source: unknown, ports: Ports = []) {
		for (const listener of [...this.all]) {
			listener({ data, ports, source });
		}
	}
}

/** The shell page, the wrapper document with its relay running, and the app. */
function buildStack() {
	const shell = new Listeners();
	const wrapper = new Listeners();
	const toApp: Posted[] = [];
	const appWindow = {
		postMessage: (
			message: Record<string, unknown>,
			_origin: string,
			ports: Ports = []
		) => {
			toApp.push({ message, ports });
		},
	};
	// What the wrapper sees as `window.parent`; posting to it lands in the shell
	// with the wrapper's window as the source.
	const shellHandle = {
		postMessage: (message: unknown, _origin: string, ports: Ports = []) => {
			shell.emit(message, wrapperWindow, ports);
		},
	};
	// What the shell sees as `iframe.contentWindow`.
	const wrapperWindow = {
		postMessage: (message: unknown, _origin: string, ports: Ports = []) => {
			wrapper.emit(message, shellHandle, ports);
		},
	};
	const attributes = new Map<string, string>([["sandbox", SANDBOX]]);
	const iframe = Object.assign(new EventTarget(), {
		contentWindow: wrapperWindow,
		dataset: {} as Record<string, string>,
		getAttribute: (name: string) => attributes.get(name) ?? null,
		removeAttribute: (name: string) => {
			attributes.delete(name);
		},
		setAttribute: (name: string, value: string) => {
			attributes.set(name, value);
		},
		srcdoc: wrapAppFrameDocument(SRCDOC, SANDBOX),
	});
	const relayWindow = {
		addEventListener: wrapper.addEventListener.bind(wrapper),
		parent: shellHandle,
		removeEventListener: wrapper.removeEventListener.bind(wrapper),
	};
	const relayDocument = {
		documentElement: { style: { setProperty: () => undefined } },
		getElementById: (id: string) =>
			id === APP_FRAME_ID
				? { addEventListener: () => undefined, contentWindow: appWindow }
				: null,
	};
	new Function("window", "document", "location", APP_FRAME_RELAY_SCRIPT)(
		relayWindow,
		relayDocument,
		{ replace: () => undefined }
	);
	return {
		appWindow,
		/** The app posting to `window.parent`, which is the wrapper. */
		fromApp: (data: unknown) => wrapper.emit(data, appWindow),
		iframe,
		shell,
		toApp,
		wrapper,
		wrapperWindow,
	};
}

let stack: ReturnType<typeof buildStack>;
let cleanups: Array<() => void> = [];
let delivered: ExtensionFrameMessage[] = [];

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

function mount() {
	effects.length = 0;
	refCalls = 0;
	ExtensionHost({
		granted: new Set(),
		nonce: NONCE,
		onMessage: (message) => {
			delivered.push(message);
		},
		services: {} as HostServices,
		srcdoc: SRCDOC,
		title: "companion",
	});
	iframeRef.current = stack.iframe;
	const cleanup = effects[0]?.();
	if (cleanup) {
		cleanups.push(cleanup);
	}
}

function portGivenToApp(): MessagePort | undefined {
	return stack.toApp.find(
		(entry) => entry.message.kind === "ryu-plugin-host-port"
	)?.ports[0];
}

beforeEach(() => {
	stack = buildStack();
	Reflect.set(globalThis, "window", stack.shell);
	delivered = [];
});

afterEach(() => {
	for (const cleanup of cleanups) {
		cleanup();
	}
	cleanups = [];
	Reflect.deleteProperty(globalThis, "window");
});

describe("ExtensionHost through the app frame wrapper", () => {
	test("the host bridges the frame that holds the wrapper document", () => {
		expect(stack.iframe.srcdoc).not.toBe(SRCDOC);
		expect(stack.iframe.srcdoc).toContain("frame-src about:");
		mount();
		expect(stack.shell.all.size).toBe(1);
	});

	test("the handshake completes through the wrapper", async () => {
		mount();
		stack.fromApp(READY);
		const port = portGivenToApp();
		expect(port).toBeInstanceOf(MessagePort);
		expect(stack.toApp.map((entry) => entry.message.kind)).toEqual([
			"ryu-plugin-privacy",
			"ryu-plugin-host-port",
		]);
		expect(stack.toApp[1]?.message.nonce).toBe(NONCE);
		if (!port) {
			throw new Error("the app received no port");
		}
		// The port joins host and app directly: the host's liveness probe arrives
		// on it, and only after the ack is the app's window message delivered.
		port.onmessage = (event: MessageEvent) => {
			if (event.data?.kind === LIVENESS_PROBE_KIND) {
				port.postMessage({ kind: LIVENESS_ACK_KIND, id: event.data.id });
			}
		};
		stack.fromApp({ kind: "sketch", token: "t" });
		const sketched = () => delivered.some((entry) => entry.kind === "sketch");
		for (let attempt = 0; attempt < 20 && !sketched(); attempt++) {
			await tick();
		}
		expect(delivered).toContainEqual({ kind: "sketch", token: "t" });
		port.close();
	});

	test("a ready from a window that is not the wrapped app gets no port", () => {
		mount();
		const stranger = { postMessage: () => undefined };
		// Straight at the shell page: the source is not the wrapper frame.
		stack.shell.emit(READY, stranger);
		// Into the wrapper: its relay passes on only its own app frame.
		stack.wrapper.emit(READY, stranger);
		// From the app window but past the wrapper, straight at the shell page.
		stack.shell.emit(READY, stack.appWindow);
		expect(stack.toApp).toEqual([]);
		// The wrapped app itself is not locked out by those attempts.
		stack.fromApp(READY);
		expect(portGivenToApp()).toBeInstanceOf(MessagePort);
		portGivenToApp()?.close();
	});

	test("a wrong nonce through the wrapper gets no port", () => {
		mount();
		stack.fromApp({ kind: "ryu-plugin-ready", nonce: "guessed" });
		expect(stack.toApp).toEqual([]);
	});

	test("a second ready through the wrapper transfers no second port", () => {
		mount();
		stack.fromApp(READY);
		stack.fromApp(READY);
		const ports = stack.toApp.filter(
			(entry) => entry.message.kind === "ryu-plugin-host-port"
		);
		expect(ports).toHaveLength(1);
		ports[0]?.ports[0]?.close();
	});
});
