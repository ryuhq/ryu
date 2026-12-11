"use client";

// Keeps one holder of an agent's ACP picks in step with the stored access
// choice when ANOTHER holder changes it.
//
// The access choice (the permission mode and the approval-like options) is set
// in the agent editor's Permissions tab. A chat with the same agent can stay
// mounted in another tab while that happens, and an agent can change its own
// mode in a chat while the editor is open. Each holder of the shared hook
// (`useAcpSections`) seeds its state from storage once per agent, so without
// this the chat would go on sending the pick it was mounted with.
//
// A change made elsewhere is handed to the shared hook through the two channels
// it already has for a change it did not make itself: `streamedMode` and
// `streamedConfig`. The hook adopts the value and writes it back to the store,
// which is the value already stored, so nothing is written and no notice goes
// round again. The store is NOT re-identified to force a re-seed: a re-seed
// also resets the model and every option, and would drop a model or effort a
// conversation was given for itself only (`streamedControl`).
//
// Only the access choice syncs. Reasoning effort and every other option keep
// today's behaviour (the pick a composer was mounted with), because nothing
// outside a composer sets them.

import type {
	AcpConfigOption,
	AcpSelectionStore,
	StreamedAcpConfig,
} from "@ryu/blocks/composer/composer-acp-sections.ts";
import { isAccessConfigOption } from "@ryu/blocks/composer/composer-approval-sections.ts";
import { useEffect, useRef, useState } from "react";
import {
	getAcpConfig,
	getAcpMode,
	getAcpModel,
	setAcpConfigValue,
	setAcpMode,
	setAcpModel,
	subscribeAcpSelections,
} from "@/src/lib/acp-selections.ts";

export interface AcpSelectionSyncParams {
	/** The agent this holder shows. A change for another agent is ignored. */
	agentId: string | null;
	/** The agent's advertised options, to tell an access option from the rest. */
	configOptions: readonly AcpConfigOption[] | null | undefined;
	/** The live chat stream's own config write-back, if this holder has one. */
	streamedConfig?: StreamedAcpConfig | null;
	/** The live chat stream's own mode change, if this holder has one. */
	streamedMode?: string | null;
	streamedModeKey?: string | null;
}

export interface AcpSelectionSync {
	/** This holder's store: the desktop's storage, with its writes signed. */
	store: AcpSelectionStore;
	/** What to pass on as `streamedConfig`: the newer of stream and store. */
	streamedConfig: StreamedAcpConfig | null | undefined;
	/** What to pass on as `streamedMode`: the newer of stream and store. */
	streamedMode: string | null | undefined;
	streamedModeKey: string | null | undefined;
}

/** A mode another holder stored, and the stream emission it came after. */
interface StoredMode {
	after: string | null;
	key: string;
	mode: string;
}

/** Access options another holder stored, and the emission they came after. */
interface StoredConfig {
	after: string | null;
	streamed: StreamedAcpConfig;
}

// Emission keys for changes read off the store. The prefix keeps them apart
// from a stream part's `messageId:partIndex`.
let storedEmissions = 0;
function nextStoredKey(): string {
	storedEmissions += 1;
	return `stored:${storedEmissions}`;
}

function createHolder() {
	const origin = {};
	const store: AcpSelectionStore = {
		getAcpConfig,
		getAcpMode,
		getAcpModel,
		setAcpConfigValue: (agentId, configId, valueId) =>
			setAcpConfigValue(agentId, configId, valueId, origin),
		setAcpMode: (agentId, modeId) => setAcpMode(agentId, modeId, origin),
		setAcpModel,
	};
	return { origin, store };
}

export function useAcpSelectionSync({
	agentId,
	configOptions,
	streamedConfig,
	streamedMode,
	streamedModeKey,
}: AcpSelectionSyncParams): AcpSelectionSync {
	// One store per holder, stable for its life: the shared hook lists the store
	// as an effect dependency and re-seeds every pick when it changes.
	const [holder] = useState(createHolder);
	const [storedMode, setStoredMode] = useState<StoredMode | null>(null);
	const [storedConfig, setStoredConfig] = useState<StoredConfig | null>(null);

	// The emission the stream is on now. A change read off the store counts until
	// the stream emits again, and then the stream's newer word wins.
	const modeEmission = streamedModeKey ?? streamedMode ?? null;
	const configEmission = streamedConfig?.key ?? null;

	const live = useRef({ agentId, configEmission, configOptions, modeEmission });
	live.current = { agentId, configEmission, configOptions, modeEmission };

	useEffect(() => {
		// One write-back can store several options in a row (the shared hook
		// persists a streamed map pair by pair). They are gathered and handed over
		// as one map, so none is lost to the next.
		let gathered: Record<string, string> | null = null;
		let unsubscribed = false;
		const flush = () => {
			const config = gathered;
			gathered = null;
			if (unsubscribed || !config) {
				return;
			}
			setStoredConfig({
				after: live.current.configEmission,
				streamed: { config, key: nextStoredKey() },
			});
		};
		const unsubscribe = subscribeAcpSelections((change) => {
			const now = live.current;
			if (change.origin === holder.origin || change.agentId !== now.agentId) {
				return;
			}
			const { configId } = change;
			if (configId === null) {
				setStoredMode({
					after: now.modeEmission,
					key: nextStoredKey(),
					mode: change.value,
				});
				return;
			}
			const option = (now.configOptions ?? []).find(
				(candidate) => candidate.id === configId
			);
			if (!(option && isAccessConfigOption(option))) {
				return;
			}
			if (!gathered) {
				gathered = {};
				queueMicrotask(flush);
			}
			gathered[configId] = change.value;
		});
		return () => {
			unsubscribed = true;
			unsubscribe();
		};
	}, [holder]);

	const modeFromStore =
		storedMode !== null && storedMode.after === modeEmission;
	const configFromStore =
		storedConfig !== null && storedConfig.after === configEmission;
	return {
		store: holder.store,
		streamedConfig: configFromStore ? storedConfig.streamed : streamedConfig,
		streamedMode: modeFromStore ? storedMode.mode : streamedMode,
		streamedModeKey: modeFromStore ? storedMode.key : streamedModeKey,
	};
}
