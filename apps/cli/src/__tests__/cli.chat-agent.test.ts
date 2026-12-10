// `ryu-cli chat --agent <id>` must route the turn to that agent: the CLI
// passes `agentId` to the chat stream, which sends it as `agent_id`
// (core/chatStream.ts). Without `--agent`, Core's default agent applies.

import { expect, test } from "bun:test";
import { runCli } from "../cli/dispatch.ts";
import type { ChatStreamOptions } from "../core/chatStream.ts";
import { makeIo, stubApi } from "./cli-dispatch-fixtures.ts";

async function chatOptions(argv: string[]) {
	const seen: ChatStreamOptions[] = [];
	const cap = makeIo();
	const code = await runCli(argv, {
		io: cap.io,
		api: stubApi({
			streamChat: (_t, _turns, options, handlers) => {
				seen.push(options);
				handlers.onTextDelta("ok");
				handlers.onDone();
				return Promise.resolve();
			},
		}),
	});
	return { code, seen };
}

test("chat --agent sends the chosen agent", async () => {
	const run = await chatOptions(["chat", "hello", "--agent", "agent-7"]);
	expect(run.code).toBe(0);
	expect(run.seen).toEqual([{ agentId: "agent-7" }]);
});

test("chat --agent=<id> before the message works too", async () => {
	const run = await chatOptions(["chat", "--agent=agent-7", "hello"]);
	expect(run.code).toBe(0);
	expect(run.seen).toEqual([{ agentId: "agent-7" }]);
});

test("chat without --agent leaves the agent to Core", async () => {
	const run = await chatOptions(["chat", "hello"]);
	expect(run.code).toBe(0);
	expect(run.seen).toEqual([{}]);
});
