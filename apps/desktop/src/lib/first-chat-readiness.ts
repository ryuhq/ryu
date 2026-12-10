// apps/desktop/src/lib/first-chat-readiness.ts
//
// One readiness answer for the default agent's first chat. A new user with no
// cloud account needs the llama.cpp engine, a chat model of several GB and the
// agent runtime before the first answer can come. Core already reports each of
// these (the download center, `/api/setup/status/llamacpp`, and the
// `agentRuntime` field of `/api/health`), but only the log said why chat did
// not answer. This pure function folds them into one state with a cause a
// person understands. The hook `useFirstChatReadiness` feeds it.

import type { DownloadTask } from "@/src/lib/api/downloads.ts";

/** The llama.cpp install state as `/api/setup/status/llamacpp` reports it. */
export type EngineInstallState =
	| "installed"
	| "installing"
	| "failed"
	| "not_installed"
	| "unknown";

/** The runtime part of `/api/health` (`agentRuntime`); absent on older Cores. */
export interface AgentRuntimeStatus {
	cause: string | null;
	retryable: boolean;
	state: "ready" | "setting_up" | "missing" | "failed";
}

export interface FirstChatReadinessInput {
	/** The agent runtime, or null when Core does not report it. */
	agentRuntime: AgentRuntimeStatus | null;
	/** The llama.cpp install state. */
	engine: EngineInstallState;
	/** False only when the browser knows it is offline. */
	online: boolean;
	/** Every task the download center reports. */
	tasks: readonly DownloadTask[];
}

export interface DownloadProgress {
	/** Completion 0 to 100 when the size is known, else null. */
	percent: number | null;
	receivedBytes: number;
	/** Seconds left at the current speed, or null when unknown. */
	secondsLeft: number | null;
	totalBytes: number | null;
}

export type FirstChatReadiness =
	| { state: "ready" }
	| { state: "runtime_setting_up" }
	| { state: "runtime_failed"; cause: string | null }
	| { state: "engine_installing"; progress: DownloadProgress | null }
	| { state: "model_downloading"; progress: DownloadProgress }
	| { state: "model_paused"; downloadId: string; progress: DownloadProgress }
	| {
			state: "download_failed";
			/** The download center task to retry, or null when none can be. */
			downloadId: string | null;
	  }
	| { state: "offline" };

export type FirstChatReadinessState = FirstChatReadiness["state"];

const READY: FirstChatReadiness = { state: "ready" };

function isUnfinished(task: DownloadTask): boolean {
	return (
		task.state === "queued" ||
		task.state === "active" ||
		task.state === "verifying" ||
		task.state === "paused"
	);
}

export function downloadProgress(task: DownloadTask): DownloadProgress {
	const total =
		task.total_bytes && task.total_bytes > 0 ? task.total_bytes : null;
	const received = total
		? Math.min(task.received_bytes, total)
		: task.received_bytes;
	const speed = task.speed_bps && task.speed_bps > 0 ? task.speed_bps : null;
	return {
		percent: total ? Math.min(100, (received / total) * 100) : null,
		receivedBytes: received,
		secondsLeft: total && speed ? Math.ceil((total - received) / speed) : null,
		totalBytes: total,
	};
}

/** Newest first, so a retried task wins over the failed row it replaced. */
function newestFirst(tasks: readonly DownloadTask[]): DownloadTask[] {
	return [...tasks].sort((a, b) => b.created_at - a.created_at);
}

/**
 * Derive the first chat's readiness. Only the local stack counts: a chat
 * model download is a blocker only while no chat model download has completed
 * in this session, so installing a second model later never holds a chat.
 */
export function deriveFirstChatReadiness(
	input: FirstChatReadinessInput
): FirstChatReadiness {
	const tasks = newestFirst(input.tasks);
	const engineTasks = tasks.filter((t) => t.role === "engine");
	const modelTasks = tasks.filter((t) => t.role === "chat_model");
	const modelDone = modelTasks.some((t) => t.state === "completed");
	const engineDone =
		input.engine === "installed" ||
		(input.engine === "unknown" &&
			engineTasks.some((t) => t.state === "completed"));

	const runtime = input.agentRuntime;
	if (runtime?.state === "failed") {
		return { state: "runtime_failed", cause: runtime.cause };
	}

	const pendingModel = modelDone ? undefined : modelTasks.find(isUnfinished);
	const pendingEngine = engineDone ? undefined : engineTasks.find(isUnfinished);
	const failedModel = modelDone
		? undefined
		: modelTasks.find((t) => t.state === "failed");
	const failedEngine = engineDone
		? undefined
		: engineTasks.find((t) => t.state === "failed");

	// A failed row matters only when no newer attempt of that role is running.
	const failed =
		(failedEngine && !pendingEngine ? failedEngine : undefined) ??
		(failedModel && !pendingModel ? failedModel : undefined);
	const somethingPending =
		Boolean(pendingModel || pendingEngine || failed) ||
		input.engine === "installing" ||
		input.engine === "failed" ||
		runtime?.state === "setting_up" ||
		runtime?.state === "missing";
	if (!somethingPending) {
		return READY;
	}
	if (!input.online) {
		return { state: "offline" };
	}
	if (failed) {
		return {
			state: "download_failed",
			downloadId: failed.retryable ? failed.id : null,
		};
	}
	if (input.engine === "failed" && !pendingEngine) {
		return { state: "download_failed", downloadId: null };
	}
	if (pendingEngine || input.engine === "installing") {
		return {
			state: "engine_installing",
			progress: pendingEngine ? downloadProgress(pendingEngine) : null,
		};
	}
	if (pendingModel?.state === "paused") {
		return {
			state: "model_paused",
			downloadId: pendingModel.id,
			progress: downloadProgress(pendingModel),
		};
	}
	if (pendingModel) {
		return {
			state: "model_downloading",
			progress: downloadProgress(pendingModel),
		};
	}
	return { state: "runtime_setting_up" };
}

/** States in which a message is held until the first chat is ready. */
export function holdsFirstMessage(readiness: FirstChatReadiness): boolean {
	return readiness.state !== "ready";
}
