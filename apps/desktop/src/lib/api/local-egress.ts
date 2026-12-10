// apps/desktop/src/lib/api/local-egress.ts
//
// "Route traffic through this computer": this desktop's Core becomes the network
// exit for the user's own cloud nodes, so sites see this computer's IP address.
//
// The setting lives on the LOCAL Core (never the active node), which dials out to
// each node itself. Node credentials are short-lived delegations that Core keeps
// only in memory, so the app re-supplies them whenever it refreshes managed
// nodes (the node store does this on its token-refresh cadence).
//
// Separately, this computer can route the MODEL traffic of the user's own
// self-hosted computers (a server on their tailnet), one switch per computer.
// Core reaches such a computer over the private network only and carries model
// provider hosts only (`scope: "models"`); `detach` turns one off.
//
//   GET /api/local-egress/desktop  -> { enabled, modelNodeIds, nodes: [{ nodeId, scope, state, … }] }
//   PUT /api/local-egress/desktop  <- { enabled, deviceName?, nodes }

import { z } from "zod";
import { getActiveUserId } from "@/lib/auth-client.ts";
import { type ApiTarget, request } from "./client.ts";
import type { ManagedNode } from "./managed-nodes.ts";

export type DesktopRouteLinkState =
	| { state: "connecting" }
	| { connectedSinceMs: number; state: "connected" }
	| { error: string; state: "offline" }
	| { state: "disabled_by_admin" }
	| { state: "unauthorized" };

/** What this computer carries for a node: everything, or model providers only. */
export type DesktopRouteScope = "all" | "models";

export type DesktopRouteLink = DesktopRouteLinkState & {
	/** Round trip of the link's last answered ping. */
	latencyMs?: number | undefined;
	nodeId: string;
	scope?: DesktopRouteScope | undefined;
};

export interface DesktopRouteStatus {
	enabled: boolean;
	/** The self-hosted computers whose model traffic this computer routes. */
	modelNodeIds?: string[] | undefined;
	nodes: DesktopRouteLink[];
}

export interface DesktopRouteNode {
	/** Stop routing this node and tell it to return to its own network. */
	detach?: boolean;
	nodeId: string;
	scope?: DesktopRouteScope;
	token: string;
	url: string;
}

// Core's `exit::ExitStatus`: `LinkState` is flattened into each node row and
// tagged by `state`.
const routeScopeSchema = z.enum(["all", "models"]);

// Fields every link row carries, whatever its state.
const linkFields = {
	latencyMs: z.number().optional(),
	nodeId: z.string(),
	scope: routeScopeSchema.optional(),
};

const desktopRouteLinkSchema = z.discriminatedUnion("state", [
	z.object({ ...linkFields, state: z.literal("connecting") }),
	z.object({
		...linkFields,
		connectedSinceMs: z.number(),
		state: z.literal("connected"),
	}),
	z.object({
		...linkFields,
		error: z.string(),
		state: z.literal("offline"),
	}),
	z.object({ ...linkFields, state: z.literal("disabled_by_admin") }),
	z.object({ ...linkFields, state: z.literal("unauthorized") }),
]) satisfies z.ZodType<DesktopRouteLink>;

const desktopRouteStatusSchema = z.object({
	enabled: z.boolean(),
	modelNodeIds: z.array(z.string()).optional(),
	nodes: z.array(desktopRouteLinkSchema),
}) satisfies z.ZodType<DesktopRouteStatus>;

const ROUTE_PATH = "/api/local-egress/desktop";

export function fetchDesktopRoute(
	target: ApiTarget
): Promise<DesktopRouteStatus> {
	return request(target, ROUTE_PATH, undefined, desktopRouteStatusSchema);
}

export function configureDesktopRoute(
	target: ApiTarget,
	body: { deviceName?: string; enabled: boolean; nodes: DesktopRouteNode[] }
): Promise<DesktopRouteStatus> {
	return request(
		target,
		ROUTE_PATH,
		{ method: "PUT", body },
		desktopRouteStatusSchema
	);
}

/**
 * The nodes this computer may route: managed nodes the signed-in user owns
 * personally, with a reachable URL and a fresh node credential. Shared org and
 * team nodes are excluded, so one member's desktop never carries the traffic
 * of a node other members also use.
 */
export function routableNodes(
	managed: readonly ManagedNode[],
	userId: string | null
): DesktopRouteNode[] {
	if (!userId) {
		return [];
	}
	return managed.flatMap((node) =>
		node.ownerUserId === userId && node.url?.trim() && node.userJwt?.trim()
			? [{ nodeId: node.id, token: node.userJwt, url: node.url }]
			: []
	);
}

/** One of the user's own computers, as the node list holds it. */
export interface OwnComputer {
	name: string;
	token: string | null;
	url: string;
}

const TRAILING_SLASHES = /\/+$/;

/**
 * The id Core keeps for a self-hosted computer: its address without a trailing
 * slash. The node list has no other stable key for a computer the user added.
 */
export function computerNodeId(url: string): string {
	return url.trim().replace(TRAILING_SLASHES, "").toLowerCase();
}

/**
 * The self-hosted computers to route model traffic for: the chosen ones that
 * are still in the node list and have a node token. Each is sent with scope
 * `models`, so Core dials it over the private network only and carries model
 * provider hosts only.
 */
export function modelRouteNodes(
	computers: readonly OwnComputer[],
	chosenIds: readonly string[]
): DesktopRouteNode[] {
	const chosen = new Set(chosenIds);
	return computers.flatMap((computer) => {
		const nodeId = computerNodeId(computer.url);
		const token = computer.token?.trim();
		return nodeId && token && chosen.has(nodeId)
			? [{ nodeId, scope: "models" as const, token, url: computer.url }]
			: [];
	});
}

/**
 * The computers the user added by address: every listed node that is neither
 * this computer nor a Ryu Cloud node. Read from the node store on demand; the
 * store imports this module, so it is loaded lazily here.
 */
export async function ownComputers(): Promise<OwnComputer[]> {
	const { isLocalNode, useNodeStore } = await import(
		"@/src/store/useNodeStore.ts"
	);
	return useNodeStore
		.getState()
		.localNodes.filter((node) => !(node.managed || isLocalNode(node)));
}

/** A readable name for this computer, shown on the cloud node while attached. */
export function desktopDeviceName(): string {
	if (typeof navigator === "undefined") {
		return "Desktop";
	}
	const platform = navigator.userAgent.includes("Mac")
		? "Mac"
		: navigator.userAgent.includes("Windows")
			? "Windows PC"
			: "Linux computer";
	return `${platform} desktop`;
}

/**
 * Re-supply fresh node credentials to the local Core while the setting is on.
 * Best-effort and silent: a missing local Core or an offline control plane
 * leaves the existing routes running until the next refresh.
 */
export async function syncDesktopRoute(
	local: ApiTarget,
	managed: readonly ManagedNode[]
): Promise<void> {
	try {
		const current = await fetchDesktopRoute(local);
		const chosen = current.modelNodeIds ?? [];
		if (!(current.enabled || chosen.length > 0)) {
			return;
		}
		// The cloud setting is passed back unchanged: this call only renews
		// credentials. Core holds them in memory, so the chosen self-hosted
		// computers are supplied again too.
		await configureDesktopRoute(local, {
			enabled: current.enabled,
			deviceName: desktopDeviceName(),
			nodes: [
				...(current.enabled ? routableNodes(managed, getActiveUserId()) : []),
				...modelRouteNodes(await ownComputers(), chosen),
			],
		});
	} catch {
		// Older Core without the route, or Core restarting: retry next refresh.
	}
}

// ── Provider routes (on the cloud node) ──────────────────────────────────────
//
// A cloud node can also send one model provider's traffic through the routing
// desktop, for providers that refuse data-center addresses (Claude subscription
// logins). Unlike the desktop setting above, this lives on the NODE, so it is
// read and written through the active node target.
//
// A provider route fails closed while the routing computer is away. The node
// owner can allow a fallback per provider (`fallback`): the node's own network
// is then used after the routing computer has been unreachable for a short
// while. `path` is where the route's connections went since the node started.
//
//   GET /api/local-egress/route/providers -> { route, providers: [{ id, enabled, fallback, path? }] }
//   PUT /api/local-egress/route/providers <- { id, enabled, fallback? }

export type ProviderRouteId = "claude";

export interface NodeRouteStatus {
	/** The org allows routing through a desktop. */
	allowed: boolean;
	connected: boolean;
	desktop: string | null;
	/** A desktop asked to route this node and has not turned it off. */
	routed: boolean;
	/** What the routing desktop carries (absent on an older node: everything). */
	scope?: DesktopRouteScope | undefined;
	supported: boolean;
}

/** Where one provider connection went. */
export type ProviderRoutePath = "router" | "fallback" | "refused";

/** The path a provider route's connections took since the node started. */
export interface ProviderRoutePathRecord {
	fallback: number;
	last: ProviderRoutePath;
	lastAtMs: number;
	refused: number;
	router: number;
}

export interface ProviderRouteState {
	enabled: boolean;
	/** The owner allowed the node's own network while the router is away. */
	fallback?: boolean | undefined;
	id: string;
	path?: ProviderRoutePathRecord | undefined;
}

export interface ProviderRoutesStatus {
	providers: ProviderRouteState[];
	route: NodeRouteStatus;
}

const providerRoutesStatusSchema = z.object({
	providers: z.array(
		z.object({
			enabled: z.boolean(),
			fallback: z.boolean().optional(),
			id: z.string(),
			path: z
				.object({
					fallback: z.number(),
					last: z.enum(["router", "fallback", "refused"]),
					lastAtMs: z.number(),
					refused: z.number(),
					router: z.number(),
				})
				.optional(),
		})
	),
	route: z.object({
		allowed: z.boolean(),
		connected: z.boolean(),
		desktop: z.string().nullable(),
		routed: z.boolean(),
		scope: routeScopeSchema.optional(),
		supported: z.boolean(),
	}),
}) satisfies z.ZodType<ProviderRoutesStatus>;

const PROVIDER_ROUTES_PATH = "/api/local-egress/route/providers";

export function fetchProviderRoutes(
	target: ApiTarget
): Promise<ProviderRoutesStatus> {
	return request(
		target,
		PROVIDER_ROUTES_PATH,
		undefined,
		providerRoutesStatusSchema
	);
}

export function configureProviderRoute(
	target: ApiTarget,
	body: { enabled: boolean; fallback?: boolean; id: ProviderRouteId }
): Promise<ProviderRoutesStatus> {
	return request(
		target,
		PROVIDER_ROUTES_PATH,
		{ method: "PUT", body },
		providerRoutesStatusSchema
	);
}
