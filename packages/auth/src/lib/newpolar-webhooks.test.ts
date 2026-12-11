import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Webhook } from "standardwebhooks";
import {
	PolarWebhookVerificationError,
	UnifiedPolarWebhookVerificationError,
	validatePolarEvent,
} from "./newpolar-webhooks.ts";

const legacySecret = "legacy-polar-secret";
const modernSecret = `whsec_${Buffer.from(
	Uint8Array.from({ length: 32 }, (_, index) => (index * 17 + 3) % 256)
).toString("base64")}`;
const otherModernSecret = `whsec_${Buffer.from(
	Uint8Array.from({ length: 32 }, (_, index) => (index * 19 + 7) % 256)
).toString("base64")}`;
// Polar's older secrets are `whsec_` plus plain text, not always base64
const undecodableSecret = "whsec_not*base64!text?with~other-signs";

/**
 * How Polar signs. "standard": the HMAC key is the base64 decoded suffix of a
 * `whsec_` secret (endpoints made since 8 September 2026). "legacy": the key
 * is the UTF-8 bytes of the whole secret text, prefix included (older
 * endpoints, and every secret without the prefix).
 */
type Scheme = "standard" | "legacy";

function signingKey(secret: string, scheme: Scheme): string {
	return scheme === "standard"
		? secret
		: Buffer.from(secret, "utf8").toString("base64");
}

function eventBody(): string {
	const timestamp = new Date().toISOString();
	return JSON.stringify({
		type: "customer_seat.assigned",
		timestamp,
		data: {
			created_at: timestamp,
			modified_at: timestamp,
			id: "seat-test",
			status: "pending",
			customer_id: "customer-test",
		},
	});
}

function refundBody(reason: string): string {
	const sentAt = "2026-11-22T04:00:00.000Z";
	return JSON.stringify({
		type: "refund.created",
		timestamp: sentAt,
		data: {
			created_at: sentAt,
			modified_at: null,
			id: "refund-test",
			metadata: {},
			status: "succeeded",
			reason,
			amount: 2000,
			tax_amount: 380,
			currency: "usd",
			organization_id: "polar-organization-test",
			order_id: "order-test",
			subscription_id: "subscription-test",
			customer_id: "customer-test",
			revoke_benefits: false,
			dispute: null,
		},
	});
}

function signedHeaders(
	secret: string,
	body: string,
	scheme: Scheme = secret.startsWith("whsec_") ? "standard" : "legacy",
	timestamp = new Date()
) {
	return {
		"webhook-id": "msg-test",
		"webhook-timestamp": Math.floor(timestamp.getTime() / 1000).toString(),
		"webhook-signature": new Webhook(signingKey(secret, scheme)).sign(
			"msg-test",
			timestamp,
			body
		),
	};
}

function expectSeatEvent(parsed: ReturnType<typeof validatePolarEvent>) {
	if (parsed.type !== "customer_seat.assigned") {
		throw new Error("Expected assigned seat event");
	}
	expect(parsed.type).toBe("customer_seat.assigned");
	expect(parsed.data.customerId).toBe("customer-test");
}

/** The error a call throws, or null. */
function thrownBy(run: () => unknown): unknown {
	try {
		run();
	} catch (error) {
		return error;
	}
	return null;
}

afterEach(() => {
	mock.restore();
});

describe("Polar webhook verification", () => {
	test("verifies whsec_ keys and parses the current SDK event schema", () => {
		const body = eventBody();
		expectSeatEvent(
			validatePolarEvent(body, signedHeaders(modernSecret, body), modernSecret)
		);
	});

	test("rejects a whsec_ delivery signed by a different key", () => {
		const body = eventBody();

		expect(() =>
			validatePolarEvent(
				body,
				signedHeaders(modernSecret, body),
				otherModernSecret
			)
		).toThrow(UnifiedPolarWebhookVerificationError);
	});

	test("rejects a tampered body", () => {
		const body = eventBody();

		expect(() =>
			validatePolarEvent(
				`${body} `,
				signedHeaders(modernSecret, body),
				modernSecret
			)
		).toThrow(PolarWebhookVerificationError);
	});

	test("rejects a stale whsec_ delivery", () => {
		const body = eventBody();
		const stale = new Date(Date.now() - 10 * 60 * 1000);

		expect(() =>
			validatePolarEvent(
				body,
				signedHeaders(modernSecret, body, "standard", stale),
				modernSecret
			)
		).toThrow(UnifiedPolarWebhookVerificationError);
	});

	test("keeps the legacy raw-secret SDK verification path", () => {
		const body = eventBody();
		expectSeatEvent(
			validatePolarEvent(body, signedHeaders(legacySecret, body), legacySecret)
		);
	});
});

// Polar picks the scheme by the day the endpoint's secret was made, not by its
// prefix. Ryu's production endpoint is older than the change and its secret
// starts with whsec_, so every delivery was signed the legacy way and refused.
const whsecCases: [string, string, Scheme][] = [
	["a whsec_ secret signed the standard way", modernSecret, "standard"],
	["a whsec_ secret signed the legacy way", modernSecret, "legacy"],
	[
		"a whsec_ secret that is not base64, signed the legacy way",
		undecodableSecret,
		"legacy",
	],
];

for (const [name, secret, scheme] of whsecCases) {
	describe(`Polar webhook verification, ${name}`, () => {
		test("accepts the delivery and parses the event", () => {
			const body = eventBody();
			expectSeatEvent(
				validatePolarEvent(body, signedHeaders(secret, body, scheme), secret)
			);
		});

		test("accepts a Buffer body", () => {
			const body = eventBody();
			expectSeatEvent(
				validatePolarEvent(
					Buffer.from(body, "utf8"),
					signedHeaders(secret, body, scheme),
					secret
				)
			);
		});

		test("rejects a tampered body", () => {
			const body = eventBody();
			expect(() =>
				validatePolarEvent(
					`${body} `,
					signedHeaders(secret, body, scheme),
					secret
				)
			).toThrow(UnifiedPolarWebhookVerificationError);
		});

		test("rejects a delivery signed with another secret, by either scheme", () => {
			const body = eventBody();
			for (const senderScheme of ["standard", "legacy"] as const) {
				expect(() =>
					validatePolarEvent(
						body,
						signedHeaders(otherModernSecret, body, senderScheme),
						secret
					)
				).toThrow(UnifiedPolarWebhookVerificationError);
			}
		});

		test("rejects a delivery older or newer than five minutes", () => {
			const body = eventBody();
			for (const minutes of [-10, 10]) {
				const moved = new Date(Date.now() + minutes * 60 * 1000);
				expect(() =>
					validatePolarEvent(
						body,
						signedHeaders(secret, body, scheme, moved),
						secret
					)
				).toThrow(UnifiedPolarWebhookVerificationError);
			}
		});

		test("rejects a delivery with a header missing", () => {
			const body = eventBody();
			const headers = signedHeaders(secret, body, scheme);
			for (const name of Object.keys(headers) as (keyof typeof headers)[]) {
				const { [name]: _dropped, ...rest } = headers;
				expect(() => validatePolarEvent(body, rest, secret)).toThrow(
					UnifiedPolarWebhookVerificationError
				);
			}
			expect(() => validatePolarEvent(body, {}, secret)).toThrow(
				UnifiedPolarWebhookVerificationError
			);
		});

		test("rejects a signature that is not one", () => {
			const body = eventBody();
			const headers = signedHeaders(secret, body, scheme);
			for (const signature of ["", "v1,", "v1,AAAA", "not-a-signature"]) {
				expect(() =>
					validatePolarEvent(
						body,
						{ ...headers, "webhook-signature": signature },
						secret
					)
				).toThrow(UnifiedPolarWebhookVerificationError);
			}
		});

		test("reads a refund with an unlisted reason as other", () => {
			const warn = spyOn(console, "warn").mockImplementation(() => undefined);
			const body = refundBody("tax_refund");
			const parsed = validatePolarEvent(
				body,
				signedHeaders(secret, body, scheme),
				secret
			);
			if (parsed.type !== "refund.created") {
				throw new Error("Expected a refund event");
			}
			expect(parsed.data.reason).toBe("other");
			expect(parsed.data.orderId).toBe("order-test");
			expect(warn).toHaveBeenCalledTimes(1);
		});

		test("a signed event of a type Ryu does not read is not a signature failure", () => {
			const body = JSON.stringify({ type: "made.up_event", data: {} });
			const error = thrownBy(() =>
				validatePolarEvent(body, signedHeaders(secret, body, scheme), secret)
			);
			expect(error).toBeInstanceOf(Error);
			expect(error).not.toBeInstanceOf(UnifiedPolarWebhookVerificationError);
		});

		test("a refused delivery writes nothing to the log and keeps the secret out of the error", () => {
			const logs = (["log", "info", "warn", "error", "debug"] as const).map(
				(level) => spyOn(console, level).mockImplementation(() => undefined)
			);
			const body = eventBody();
			const headers = signedHeaders(otherModernSecret, body, scheme);
			const error = thrownBy(() => validatePolarEvent(body, headers, secret));

			expect(error).toBeInstanceOf(UnifiedPolarWebhookVerificationError);
			const message = error instanceof Error ? error.message : "";
			expect(message).not.toContain(secret);
			expect(message).not.toContain(secret.slice("whsec_".length));
			expect(message).not.toContain(headers["webhook-signature"]);
			expect(message).not.toContain("customer-test");
			for (const log of logs) {
				expect(log).not.toHaveBeenCalled();
			}
		});
	});
}

describe("Polar webhook verification, a secret without the whsec_ prefix", () => {
	test("is checked with the legacy key only", () => {
		const body = eventBody();
		// The same text read as a Standard Webhooks base64 key is another key,
		// and a delivery signed with that one must not pass.
		const asStandardKey = Buffer.from(legacySecret, "utf8").toString("base64");
		const decodesToOtherKey = "bGVnYWN5LXBvbGFyLXNlY3JldA==";
		expect(asStandardKey).toBe(decodesToOtherKey);

		expect(() =>
			validatePolarEvent(
				body,
				signedHeaders(decodesToOtherKey, body, "legacy"),
				legacySecret
			)
		).toThrow(UnifiedPolarWebhookVerificationError);
		expectSeatEvent(
			validatePolarEvent(
				body,
				signedHeaders(legacySecret, body, "legacy"),
				legacySecret
			)
		);
	});

	test("rejects a tampered body, another secret, a stale time and missing headers", () => {
		const body = eventBody();
		const headers = signedHeaders(legacySecret, body);
		const stale = new Date(Date.now() - 10 * 60 * 1000);
		const refused = [
			() => validatePolarEvent(`${body} `, headers, legacySecret),
			() =>
				validatePolarEvent(
					body,
					signedHeaders("another-legacy-secret", body),
					legacySecret
				),
			() =>
				validatePolarEvent(
					body,
					signedHeaders(legacySecret, body, "legacy", stale),
					legacySecret
				),
			() => validatePolarEvent(body, {}, legacySecret),
		];
		for (const run of refused) {
			expect(run).toThrow(UnifiedPolarWebhookVerificationError);
		}
	});
});

describe("Polar webhook verification, the two keys of one whsec_ secret", () => {
	test("differ, so each scheme is a check of its own", () => {
		const body = eventBody();
		const now = new Date();
		const standard = signedHeaders(modernSecret, body, "standard", now);
		const legacy = signedHeaders(modernSecret, body, "legacy", now);
		expect(standard["webhook-signature"]).not.toBe(legacy["webhook-signature"]);
	});

	test("a standard signature of another whsec_ secret does not pass as legacy, nor the reverse", () => {
		const body = eventBody();
		// The sender holds only the base64 decoded bytes of another key
		for (const scheme of ["standard", "legacy"] as const) {
			expect(() =>
				validatePolarEvent(
					body,
					signedHeaders(otherModernSecret, body, scheme),
					modernSecret
				)
			).toThrow(UnifiedPolarWebhookVerificationError);
		}
	});
});
