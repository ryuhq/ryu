// A fake node for the engine list proof (`agent-provider-list-proof.tsx`).
//
// It answers the three routes the engine list of the bot editor talks to, in
// the page itself, so the proof needs no Core and the real desktop code runs
// unchanged against it: `GET /api/agents/catalog`, `GET
// /api/plugins/lifecycle-capabilities`, `POST /api/agents/catalog/install`.
// It counts every call, which is what the spec asserts on: a picture cannot
// show that nothing was installed.
//
// The scenario comes from the page URL, so one page serves every state:
//   ?opens=<engine id>     the provider the bot already points at
//   ?install=ok|hold|fail|fail-once   how the install route answers
//   ?permission=denied     the node says this user may not install
//   ?found=none            nothing is added and nothing is on this computer
//   ?theme=dark  ?locale=ar

interface CatalogRow {
	added: boolean;
	available: boolean;
	detected: boolean | null;
	id: string;
	name: string;
	policy_blocked: boolean;
}

export interface RosterOption {
	id: string;
	label: string;
}

const query = new URLSearchParams(window.location.search);

export const scenario = {
	dark: query.get("theme") === "dark",
	install: query.get("install") ?? "ok",
	locale: query.get("locale"),
	nothingFound: query.get("found") === "none",
	opens: query.get("opens") ?? (query.get("found") === "none" ? "" : "acp:pi"),
	permissionDenied: query.get("permission") === "denied",
};

const row = (
	id: string,
	name: string,
	flags: Partial<CatalogRow> = {}
): CatalogRow => ({
	added: false,
	available: true,
	detected: false,
	id,
	name,
	policy_blocked: false,
	...flags,
});

// Two ready, two found on this computer, three not installed (one with a
// name long enough to need truncating), one blocked, one unavailable.
const FULL_CATALOG: CatalogRow[] = [
	row("ryu", "Ryu", { added: true, detected: null }),
	row("acp:claude", "Claude Code", { added: true, detected: true }),
	row("acp:codex", "Codex", { detected: true }),
	row("acp:gemini", "Gemini CLI", { detected: true }),
	row("acp:goose", "Goose"),
	row("acp:opencode", "opencode"),
	row(
		"acp:qwen",
		"Qwen Code for Alibaba Cloud Model Studio, international edition"
	),
	row("acp:cursor", "Cursor", { available: false, policy_blocked: true }),
	row("acp:devin", "Devin", { available: false }),
];

const EMPTY_MACHINE_CATALOG: CatalogRow[] = [
	row("acp:claude", "Claude Code"),
	row("acp:codex", "Codex"),
	row("acp:goose", "Goose"),
];

const allowed = !scenario.permissionDenied;

/** What the node says this user may do (`GET /api/plugins/lifecycle-capabilities`).
 *  The page also seeds its query cache with it, so a pick never lands while the
 *  answer is still on its way (the editor then waits and starts nothing). */
export const capabilitiesBody = {
	node: null,
	permissions: {
		"app.disable": allowed,
		"app.enable": allowed,
		"app.install": allowed,
		"app.uninstall": allowed,
		"app.update": allowed,
	},
};

const ROSTER_LAG_MS = 400;

const state = {
	catalog: scenario.nothingFound ? EMPTY_MACHINE_CATALOG : FULL_CATALOG,
	catalogReads: 0,
	failuresLeft: scenario.install === "fail-once" ? 1 : 0,
	held: [] as (() => void)[],
	installCalls: [] as string[],
	// The roster of added agents (`GET /api/agents` in the app), which lags
	// the catalog by a moment after an install, as it does on a real node.
	roster: [] as RosterOption[],
};

const rosterOf = (catalog: CatalogRow[]): RosterOption[] =>
	catalog
		.filter((item) => item.added)
		.map((item) => ({
			id: item.id === "ryu" ? "acp:pi" : item.id,
			label: item.name,
		}));
state.roster = rosterOf(state.catalog);

const listeners = new Set<() => void>();
const notify = () => {
	for (const listener of listeners) {
		listener();
	}
};

export const fakeNode = {
	getRoster: () => state.roster,
	subscribe: (listener: () => void) => {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	},
};

declare global {
	interface Window {
		__providerProof?: {
			catalogReads: () => number;
			installCalls: () => string[];
			/** Let every held install call answer. */
			release: () => void;
		};
	}
}

window.__providerProof = {
	catalogReads: () => state.catalogReads,
	installCalls: () => [...state.installCalls],
	release: () => {
		for (const finish of state.held.splice(0)) {
			finish();
		}
	},
};

const json = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});

async function bodyOf(
	input: RequestInfo | URL,
	init: RequestInit | undefined
): Promise<{ id?: string }> {
	try {
		if (typeof init?.body === "string") {
			return JSON.parse(init.body);
		}
		if (input instanceof Request) {
			return await input.clone().json();
		}
	} catch {
		// An unreadable body installs nothing.
	}
	return {};
}

async function install(id: string): Promise<Response> {
	state.installCalls.push(id);
	if (scenario.install === "hold") {
		await new Promise<void>((resolve) => {
			state.held.push(resolve);
		});
	}
	if (scenario.install === "fail" || state.failuresLeft > 0) {
		state.failuresLeft -= 1;
		return json(
			{ error: "The adapter registry did not answer (timed out after 30 s)." },
			500
		);
	}
	state.catalog = state.catalog.map((item) =>
		item.id === id ? { ...item, added: true } : item
	);
	setTimeout(() => {
		state.roster = rosterOf(state.catalog);
		notify();
	}, ROSTER_LAG_MS);
	return json({ ok: true });
}

const realFetch = window.fetch.bind(window);

window.fetch = async (input, init) => {
	const requestUrl = input instanceof Request ? input.url : String(input);
	const url = new URL(requestUrl, window.location.href);
	if (!url.pathname.startsWith("/api/")) {
		return realFetch(input, init);
	}
	const method = (
		init?.method ?? (input instanceof Request ? input.method : "GET")
	).toUpperCase();
	if (url.pathname === "/api/agents/catalog" && method === "GET") {
		state.catalogReads += 1;
		return json({ agents: state.catalog });
	}
	if (url.pathname === "/api/plugins/lifecycle-capabilities") {
		return json(capabilitiesBody);
	}
	if (url.pathname === "/api/agents/catalog/install" && method === "POST") {
		const { id } = await bodyOf(input, init);
		return id ? install(id) : json({ error: "missing id" }, 400);
	}
	return json({ error: `not part of this proof: ${url.pathname}` }, 404);
};
