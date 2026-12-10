// apps/desktop/src/pages/ChatPage.readiness-notice.tsx
//
// The notice above the composer while the default agent's first chat is not
// ready (runtime setup, engine install, model download, a failed download, or
// no internet). It says why in plain words, shows progress, and offers the
// ways out that work today: wait, Retry or Resume, choose another agent, or
// sign in for a cloud model. A held message is named so the user knows it is
// not lost. Raw Core error text is never shown.

import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { Progress } from "@ryu/ui/components/progress.tsx";
import { formatBytes } from "@/src/components/downloads/DownloadRow.tsx";
import { useTabSelector } from "@/src/contexts/TabsContext.tsx";
import type {
	DownloadProgress,
	FirstChatReadiness,
} from "@/src/lib/first-chat-readiness.ts";
import type { FirstChatReadinessView } from "@/src/lib/use-first-chat-readiness.ts";
import { useSettingsDialog } from "@/src/store/useSettingsDialog.ts";

type Translate = ReturnType<typeof useLiteralMessages>;

function runtimeCauseText(tl: Translate, cause: string | null): string {
	switch (cause) {
		case "download_failed":
			return tl(
				"The runtime download failed. Check your connection and retry."
			);
		case "checksum_mismatch":
			return tl(
				"The runtime download did not pass its integrity check and was discarded. Retry."
			);
		case "unsupported_platform":
			return tl(
				"Ryu cannot set up its runtime on this kind of computer. Install Node.js and Bun, then restart Ryu."
			);
		case "write_failed":
			return tl(
				"Ryu could not save its runtime to disk. Check free space and retry."
			);
		default:
			return tl("Restart Ryu to try again.");
	}
}

function headline(tl: Translate, readiness: FirstChatReadiness): string {
	switch (readiness.state) {
		case "runtime_setting_up":
			return tl("Ryu is setting up its agent runtime.");
		case "runtime_failed":
			return tl("Ryu could not set up its agent runtime.");
		case "engine_installing":
			return tl("Installing the local AI engine.");
		case "model_downloading":
			return tl("Downloading the local model.");
		case "model_paused":
			return tl("The model download is paused.");
		case "download_failed":
			return tl("The model download failed.");
		case "offline":
			return tl(
				"You are offline. The download resumes when you are back online."
			);
		default:
			return "";
	}
}

function progressText(tl: Translate, progress: DownloadProgress): string {
	const received = formatBytes(progress.receivedBytes);
	const sized =
		progress.totalBytes === null
			? received
			: tl("{received} of {total}", {
					received,
					total: formatBytes(progress.totalBytes),
				});
	if (progress.secondsLeft === null) {
		return sized;
	}
	const minutes = Math.max(1, Math.ceil(progress.secondsLeft / 60));
	return tl("{sized}, about {minutes} min left", { minutes, sized });
}

function progressOf(readiness: FirstChatReadiness): DownloadProgress | null {
	if (
		readiness.state === "model_downloading" ||
		readiness.state === "model_paused"
	) {
		return readiness.progress;
	}
	if (readiness.state === "engine_installing") {
		return readiness.progress;
	}
	return null;
}

export interface FirstChatReadinessNoticeProps {
	/** The messages that wait for the first chat to be ready, oldest first. */
	heldTexts: readonly { id: string; text: string }[];
	view: FirstChatReadinessView;
}

export function FirstChatReadinessNotice({
	heldTexts,
	view,
}: FirstChatReadinessNoticeProps) {
	const tl = useLiteralMessages();
	const openTab = useTabSelector((state) => state.openTab);
	const openSettings = useSettingsDialog((state) => state.openSettings);
	const { readiness, resume, retry } = view;
	if (readiness.state === "ready") {
		return null;
	}
	const progress = progressOf(readiness);
	const canRetry =
		readiness.state === "download_failed" && readiness.downloadId !== null;
	// A cloud model answers at once, so offer it while a long wait or a failure
	// stands between the user and the first answer.
	const offerCloud =
		readiness.state === "model_downloading" ||
		readiness.state === "model_paused" ||
		readiness.state === "download_failed" ||
		readiness.state === "engine_installing";
	return (
		<div
			aria-live="polite"
			className="flex flex-col gap-2 px-3 pt-2 text-sm"
			data-testid="first-chat-readiness"
			role="status"
		>
			<p className="font-medium">{headline(tl, readiness)}</p>
			{readiness.state === "runtime_failed" ? (
				<p className="text-muted-foreground">
					{runtimeCauseText(tl, readiness.cause)}
				</p>
			) : null}
			{progress ? (
				<Progress aria-label={headline(tl, readiness)} value={progress.percent}>
					<span className="text-muted-foreground text-xs">
						{progressText(tl, progress)}
					</span>
				</Progress>
			) : null}
			{heldTexts.length > 0 ? (
				<div className="flex flex-col gap-1">
					<p className="text-muted-foreground text-xs">
						{tl("Your message is saved and sends as soon as Ryu is ready.")}
					</p>
					{heldTexts.map((held) => (
						<p
							className="line-clamp-2 whitespace-pre-wrap rounded-md bg-muted px-2 py-1 text-xs"
							key={held.id}
						>
							{held.text}
						</p>
					))}
				</div>
			) : null}
			<div className="flex flex-wrap gap-2">
				{canRetry ? (
					<Button
						onClick={() => {
							retry().catch(() => undefined);
						}}
						size="xs"
						type="button"
					>
						{tl("Retry")}
					</Button>
				) : null}
				{readiness.state === "model_paused" ? (
					<Button
						onClick={() => {
							resume().catch(() => undefined);
						}}
						size="xs"
						type="button"
					>
						{tl("Resume")}
					</Button>
				) : null}
				{offerCloud ? (
					<Button
						onClick={() => openSettings("account")}
						size="xs"
						type="button"
						variant="outline"
					>
						{tl("Sign in for a cloud model")}
					</Button>
				) : null}
				<Button
					onClick={() => openTab("/agents", { title: tl("Agents") })}
					size="xs"
					type="button"
					variant="ghost"
				>
					{tl("Choose another agent")}
				</Button>
			</div>
		</div>
	);
}
