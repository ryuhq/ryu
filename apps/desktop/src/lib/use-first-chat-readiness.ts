// apps/desktop/src/lib/use-first-chat-readiness.ts
//
// Feeds `deriveFirstChatReadiness` for the chat composer and onboarding. The
// download center tasks come from the app-wide downloads store (one SSE
// subscription mounted by the shell), the llama.cpp state from
// `/api/setup/status/llamacpp`, and the runtime part from the `agentRuntime`
// field of `/api/health` (task bun; older Cores omit it). Core is polled once
// on mount and then every 5 s only while the first chat is not ready, so a
// ready app makes no extra requests.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { useShallow } from "zustand/react/shallow";
import { useOnlineStatus } from "@/src/components/onboarding/SetupStep.model.ts";
import { useActiveTarget } from "@/src/hooks/useActiveNode.ts";
import { type ApiTarget, request } from "@/src/lib/api/client.ts";
import { resumeDownload, retryDownload } from "@/src/lib/api/downloads.ts";
import { DEFAULT_AGENT_ID } from "@/src/lib/api/preferences.ts";
import {
	type AgentRuntimeStatus,
	deriveFirstChatReadiness,
	type EngineInstallState,
	type FirstChatReadiness,
} from "@/src/lib/first-chat-readiness.ts";
import {
	selectOrderedTasks,
	useDownloadsStore,
} from "@/src/store/useDownloadsStore.ts";

const POLL_MS = 5000;

const engineStatusSchema = z
	.object({
		status: z.object({ state: z.string().optional() }).passthrough().optional(),
	})
	.passthrough();

const healthRuntimeSchema = z
	.object({
		agentRuntime: z
			.object({
				cause: z.string().nullable().optional(),
				retryable: z.boolean().optional(),
				state: z.string().optional(),
			})
			.passthrough()
			.nullable()
			.optional(),
	})
	.passthrough();

function toEngineState(state: string | undefined): EngineInstallState {
	switch (state) {
		case "installed":
		case "installing":
		case "failed":
		case "not_installed":
			return state;
		default:
			return "unknown";
	}
}

function toRuntime(
	raw: z.output<typeof healthRuntimeSchema>["agentRuntime"]
): AgentRuntimeStatus | null {
	const state = raw?.state;
	if (
		state !== "ready" &&
		state !== "setting_up" &&
		state !== "missing" &&
		state !== "failed"
	) {
		return null;
	}
	return {
		cause: raw?.cause ?? null,
		retryable: raw?.retryable ?? false,
		state,
	};
}

async function fetchEngineState(
	target: ApiTarget,
	signal: AbortSignal
): Promise<EngineInstallState> {
	try {
		const raw = await request(
			target,
			"/api/setup/status/llamacpp",
			{ signal },
			engineStatusSchema
		);
		return toEngineState(raw.status?.state);
	} catch {
		return "unknown";
	}
}

async function fetchRuntime(
	target: ApiTarget,
	signal: AbortSignal
): Promise<AgentRuntimeStatus | null> {
	try {
		const raw = await request(
			target,
			"/api/health",
			{ signal, skipAuthentication: true, skipUserJwt: true },
			healthRuntimeSchema
		);
		return toRuntime(raw.agentRuntime);
	} catch {
		return null;
	}
}

export interface FirstChatReadinessView {
	readiness: FirstChatReadiness;
	/** Resume a paused model download. */
	resume: () => Promise<void>;
	/** Retry the failed download, then ask Core again. */
	retry: () => Promise<void>;
}

const READY_VIEW: FirstChatReadiness = { state: "ready" };

/**
 * The first chat's readiness for `agentId`. Only the default agent uses the
 * local stack, so every other agent is always ready. `enabled` false (for
 * example a signed-in user, who has a cloud model) also reads as ready.
 */
export function useFirstChatReadiness(
	agentId: string | null | undefined,
	enabled = true
): FirstChatReadinessView {
	const applies = enabled && (agentId ?? DEFAULT_AGENT_ID) === DEFAULT_AGENT_ID;
	const target = useActiveTarget();
	const online = useOnlineStatus();
	const tasks = useDownloadsStore(useShallow(selectOrderedTasks));
	const [engine, setEngine] = useState<EngineInstallState>("unknown");
	const [agentRuntime, setAgentRuntime] = useState<AgentRuntimeStatus | null>(
		null
	);
	const [checked, setChecked] = useState(false);
	const [pollKey, setPollKey] = useState(0);

	const readiness = useMemo<FirstChatReadiness>(
		() =>
			applies
				? deriveFirstChatReadiness({ agentRuntime, engine, online, tasks })
				: READY_VIEW,
		[applies, agentRuntime, engine, online, tasks]
	);
	const notReady = readiness.state !== "ready";
	const notReadyRef = useRef(notReady);
	notReadyRef.current = notReady;

	useEffect(() => {
		if (!applies) {
			return;
		}
		if (checked && !notReady) {
			return;
		}
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			const [nextEngine, nextRuntime] = await Promise.all([
				fetchEngineState(target, controller.signal),
				fetchRuntime(target, controller.signal),
			]);
			if (controller.signal.aborted) {
				return;
			}
			setEngine(nextEngine);
			setAgentRuntime(nextRuntime);
			setChecked(true);
			if (notReadyRef.current) {
				timer = setTimeout(() => {
					poll().catch(() => undefined);
				}, POLL_MS);
			}
		};
		poll().catch(() => undefined);
		return () => {
			controller.abort();
			if (timer) {
				clearTimeout(timer);
			}
		};
	}, [applies, checked, notReady, target, pollKey]);

	const downloadId =
		readiness.state === "download_failed" || readiness.state === "model_paused"
			? readiness.downloadId
			: null;

	const retry = useCallback(async () => {
		if (downloadId) {
			await retryDownload(target, downloadId).catch(() => undefined);
		}
		setPollKey((key) => key + 1);
	}, [downloadId, target]);

	const resume = useCallback(async () => {
		if (downloadId) {
			await resumeDownload(target, downloadId).catch(() => undefined);
		}
		setPollKey((key) => key + 1);
	}, [downloadId, target]);

	return { readiness, resume, retry };
}
