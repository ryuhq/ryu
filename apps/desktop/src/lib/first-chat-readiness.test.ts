// apps/desktop/src/lib/first-chat-readiness.test.ts
//
// The first chat's readiness answer. The cases a new user meets on first
// launch: everything still downloading, a paused or failed model download, an
// offline machine, a runtime that could not be set up, and the plain ready
// case. A second model installed later must never hold a chat.

import { describe, expect, test } from "bun:test";
import type { DownloadTask } from "@/src/lib/api/downloads.ts";
import {
	deriveFirstChatReadiness,
	downloadProgress,
	type FirstChatReadinessInput,
	holdsFirstMessage,
} from "./first-chat-readiness.ts";

function task(over: Partial<DownloadTask> & { id: string }): DownloadTask {
	return {
		created_at: 1,
		dest_path: null,
		error: null,
		kind: "model",
		label: "chat model",
		received_bytes: 0,
		retryable: true,
		role: "chat_model",
		speed_bps: null,
		state: "active",
		total_bytes: null,
		updated_at: 1,
		url: null,
		...over,
	};
}

function input(
	over: Partial<FirstChatReadinessInput>
): FirstChatReadinessInput {
	return {
		agentRuntime: null,
		engine: "installed",
		online: true,
		tasks: [],
		...over,
	};
}

describe("deriveFirstChatReadiness", () => {
	test("ready when nothing is pending", () => {
		expect(deriveFirstChatReadiness(input({})).state).toBe("ready");
	});

	test("ready on a node that skips the local stack", () => {
		expect(
			deriveFirstChatReadiness(input({ engine: "not_installed" })).state
		).toBe("ready");
	});

	test("model download reports progress and time left", () => {
		const result = deriveFirstChatReadiness(
			input({
				tasks: [
					task({
						id: "m",
						received_bytes: 500,
						total_bytes: 2000,
						speed_bps: 100,
					}),
				],
			})
		);
		expect(result).toEqual({
			state: "model_downloading",
			progress: {
				percent: 25,
				receivedBytes: 500,
				secondsLeft: 15,
				totalBytes: 2000,
			},
		});
	});

	test("engine install comes before the model", () => {
		const result = deriveFirstChatReadiness(
			input({ engine: "installing", tasks: [task({ id: "m" })] })
		);
		expect(result.state).toBe("engine_installing");
	});

	test("paused model offers resume", () => {
		const result = deriveFirstChatReadiness(
			input({ tasks: [task({ id: "m", state: "paused" })] })
		);
		expect(result).toMatchObject({ state: "model_paused", downloadId: "m" });
	});

	test("failed model offers retry only when retryable", () => {
		const retryable = deriveFirstChatReadiness(
			input({ tasks: [task({ id: "m", state: "failed" })] })
		);
		expect(retryable).toEqual({ state: "download_failed", downloadId: "m" });
		const final = deriveFirstChatReadiness(
			input({
				tasks: [task({ id: "m", state: "failed", retryable: false })],
			})
		);
		expect(final).toEqual({ state: "download_failed", downloadId: null });
	});

	test("a newer running attempt wins over an older failed row", () => {
		const result = deriveFirstChatReadiness(
			input({
				tasks: [
					task({ id: "old", state: "failed", created_at: 1 }),
					task({ id: "new", state: "active", created_at: 2 }),
				],
			})
		);
		expect(result.state).toBe("model_downloading");
	});

	test("a second model download never holds a chat", () => {
		const result = deriveFirstChatReadiness(
			input({
				tasks: [
					task({ id: "first", state: "completed", created_at: 1 }),
					task({ id: "second", state: "active", created_at: 2 }),
				],
			})
		);
		expect(result.state).toBe("ready");
	});

	test("offline wins while something is pending", () => {
		const result = deriveFirstChatReadiness(
			input({ online: false, tasks: [task({ id: "m" })] })
		);
		expect(result.state).toBe("offline");
		expect(deriveFirstChatReadiness(input({ online: false })).state).toBe(
			"ready"
		);
	});

	test("failed engine install without a task still reports failure", () => {
		const result = deriveFirstChatReadiness(input({ engine: "failed" }));
		expect(result).toEqual({ state: "download_failed", downloadId: null });
	});

	test("runtime states from agentRuntime", () => {
		expect(
			deriveFirstChatReadiness(
				input({
					agentRuntime: {
						state: "setting_up",
						cause: null,
						retryable: false,
					},
				})
			).state
		).toBe("runtime_setting_up");
		expect(
			deriveFirstChatReadiness(
				input({
					agentRuntime: {
						state: "failed",
						cause: "download_failed",
						retryable: true,
					},
				})
			)
		).toEqual({ state: "runtime_failed", cause: "download_failed" });
	});

	test("holdsFirstMessage is false only when ready", () => {
		expect(holdsFirstMessage({ state: "ready" })).toBe(false);
		expect(holdsFirstMessage({ state: "offline" })).toBe(true);
	});
});

describe("downloadProgress", () => {
	test("unknown size gives no percent and no time left", () => {
		expect(
			downloadProgress(task({ id: "m", received_bytes: 10, speed_bps: 5 }))
		).toEqual({
			percent: null,
			receivedBytes: 10,
			secondsLeft: null,
			totalBytes: null,
		});
	});
});
