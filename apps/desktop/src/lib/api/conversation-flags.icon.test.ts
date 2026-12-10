import { afterAll, expect, test } from "bun:test";
import { setConversationIcon } from "./conversation-flags.ts";

let status = 200;
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch() {
		return status === 200
			? Response.json({ ok: true })
			: Response.json({ error: "Icon store unavailable" }, { status });
	},
});
afterAll(() => server.stop(true));
const target = {
	url: server.url.toString(),
	token: "fixture-node",
	userJwt: "fixture-user",
};

test("a saved icon resolves true", async () => {
	status = 200;
	expect(await setConversationIcon(target, "chat", { kind: "emoji" })).toBe(
		true
	);
});

test("a refused icon save rejects so the caller can tell the person", async () => {
	status = 500;
	await expect(
		setConversationIcon(target, "chat", { kind: "emoji" })
	).rejects.toThrow();
});
