import { CLOUD_TRIAL_STATES } from "@ryu/db/cloud-trial-states";
import { z } from "zod";

/**
 * The free always-on node trial, as the control plane and the apps see it.
 *
 * One place for the wire shape of `GET /api/cloud-trial` and the refusal codes
 * of `POST /api/cloud-trial/start` and `/upgrade`, so the control plane
 * (packages/api) and the chat app (apps/bot) parse the same thing. The server
 * rules (checks, caps, clocks) live in packages/api/src/lib/cloud-trial/.
 */

/** Days of the free trial, counted from the moment the node first answers. */
export const CLOUD_TRIAL_DAYS = 14;

/** Days the stopped node and its files are kept after the trial ends. */
export const CLOUD_TRIAL_KEPT_DAYS = 14;

/** The paid plan a trial upgrades to: the always-on node alone. */
export const CLOUD_PLAN_ID = "cloud";

/** The Cloud plan's monthly price in whole US dollars. */
export const CLOUD_PLAN_MONTHLY_USD = 12;

/** Lifecycle of one account's trial; each state is described with the list. */
export const cloudTrialStateSchema = z.enum(CLOUD_TRIAL_STATES);
export type CloudTrialState = z.infer<typeof cloudTrialStateSchema>;

/** Which reminder the app shows while the trial runs. */
export const cloudTrialReminderSchema = z.enum(["three_days", "last_day"]);
export type CloudTrialReminder = z.infer<typeof cloudTrialReminderSchema>;

/**
 * Why a start was refused, or why the offer is closed. The apps map each code
 * to their own words; the control plane never sends provider text.
 */
export const CLOUD_TRIAL_REFUSALS = [
	"email_unverified",
	"no_organization",
	"trial_closed",
	"has_plan",
	"trial_already_used",
	"trial_rate_limited",
	"trial_capacity_reached",
	"trial_unavailable",
	"upgrade_unavailable",
	"no_trial",
] as const;
export const cloudTrialRefusalSchema = z.enum(CLOUD_TRIAL_REFUSALS);
export type CloudTrialRefusal = z.infer<typeof cloudTrialRefusalSchema>;

/** A refusal body: `{ code }` with the HTTP status that goes with it. */
export const cloudTrialRefusalBodySchema = z.object({
	code: cloudTrialRefusalSchema,
});

/** Why the last start failed, in words the app may show. */
export const cloudTrialFailureSchema = z.enum(["start_failed", "capacity"]);
export type CloudTrialFailure = z.infer<typeof cloudTrialFailureSchema>;

const isoDateSchema = z.iso.datetime();

/** One account's trial as the app sees it. */
export const cloudTrialViewSchema = z.object({
	/** Whole days left, rounded up; null until the node answers. */
	daysLeft: z.number().int().min(0).nullable(),
	/** When the kept files are deleted; null while the trial runs. */
	deleteAfter: isoDateSchema.nullable(),
	endsAt: isoDateSchema.nullable(),
	failure: cloudTrialFailureSchema.nullable(),
	id: z.string(),
	reminder: cloudTrialReminderSchema.nullable(),
	state: cloudTrialStateSchema,
});
export type CloudTrialView = z.infer<typeof cloudTrialViewSchema>;

/** `GET /api/cloud-trial`. */
export const cloudTrialStatusSchema = z.object({
	offer: z.object({
		open: z.boolean(),
		/** Null when open; else why the button is not shown. */
		reason: cloudTrialRefusalSchema.nullable(),
	}),
	trial: cloudTrialViewSchema.nullable(),
	upgrade: z.object({
		/** False while the Cloud plan has no product configured. */
		available: z.boolean(),
		monthlyUsd: z.number(),
		plan: z.literal(CLOUD_PLAN_ID),
	}),
});
export type CloudTrialStatus = z.infer<typeof cloudTrialStatusSchema>;

/** `POST /api/cloud-trial/start` (202). */
export const cloudTrialStartReplySchema = z.object({
	trial: cloudTrialViewSchema,
});

/** `POST /api/cloud-trial/upgrade`: the hosted checkout to open. */
export const cloudTrialUpgradeReplySchema = z.object({ url: z.string() });
