import { z } from "zod";

/**
 * The free always-on node trial (packages/api lib/cloud-trial). Every name is
 * optional and the trial fails closed: with any of the Alchemy, Cloudflare,
 * image or cap settings missing, or no https `RYU_GATEWAY_URL` (operations.ts,
 * the node's only path to models), no trial can start, and the start route says
 * `trial_unavailable` (or `trial_capacity_reached` for a cap of 0).
 */
export const cloudTrialServerEnv = {
	// Alchemy's internal node API (`/internal/nodes/v1`), which creates the
	// Azure VM a trial node runs on. The key is one of Alchemy's NODE_API_KEYS
	// (Alchemy stores only its sha256). Secret: read only by the Alchemy client.
	ALCHEMY_NODE_API_URL: z.string().optional(),
	ALCHEMY_NODE_API_KEY: z.string().optional(),
	// The ryu-core image a trial node runs, by digest
	// (`registry/repository@sha256:<64 hex>`), and the Azure size it gets.
	RYU_CLOUD_NODE_IMAGE: z.string().optional(),
	RYU_CLOUD_NODE_SIZE: z.string().optional(),
	// Each node is reached only through its own Cloudflare named tunnel at
	// `https://<label>.<RYU_CLOUD_NODE_DOMAIN>`; the connector runs on the node
	// as a sidecar (`RYU_CLOUD_NODE_TUNNEL_IMAGE`, cloudflare/cloudflared by
	// digest) and only dials out, so the node opens no inbound port. The token
	// needs Account Cloudflare Tunnel edit and Zone DNS edit on that one zone.
	// Secret: read only by the tunnel client.
	CLOUDFLARE_NODE_TUNNEL_API_TOKEN: z.string().optional(),
	CLOUDFLARE_NODE_ACCOUNT_ID: z.string().optional(),
	CLOUDFLARE_NODE_ZONE_ID: z.string().optional(),
	RYU_CLOUD_NODE_DOMAIN: z.string().optional(),
	RYU_CLOUD_NODE_TUNNEL_IMAGE: z.string().optional(),
	// Caps on Azure spend: trial nodes that run or are being made
	// (`RYU_CLOUD_TRIAL_MAX_LIVE`) and stopped nodes still keeping a disk
	// (`RYU_CLOUD_TRIAL_MAX_KEPT`). Unset or 0 starts no trial.
	RYU_CLOUD_TRIAL_MAX_LIVE: z.string().optional(),
	RYU_CLOUD_TRIAL_MAX_KEPT: z.string().optional(),
	// Managed inference budget of one trial in US dollars, granted from the
	// Azure credits pool and expiring with the trial. Unset: no budget, so the
	// node has no managed inference.
	RYU_CLOUD_TRIAL_INFERENCE_USD: z.string().optional(),
	// The chat app (apps/bot) the trial's notices link to. Default
	// https://chat.ryuhq.com.
	RYU_CHAT_APP_URL: z.string().optional(),
	// HMAC key for the trial's abuse keys (verified email, client address).
	// Secret. Unset: no trial can start.
	RYU_CLOUD_TRIAL_HASH_KEY: z.string().optional(),
};
