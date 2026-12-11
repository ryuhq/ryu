// The access choice moved from the chat bar to the agent editor's Permissions
// tab. Three things must hold for that to change nothing but the place:
//
//   1. the request a turn builds from a stored pick is byte for byte what it was
//      (`acp_mode`, `acp_config`), at Code and at Ryu Work;
//   2. the chat bar's half of the sections holds no access choice;
//   3. a pick made in the editor reaches a chat that is already mounted, and a
//      mode the agent switched to in a chat reaches the editor, without either
//      losing anything else it holds.
//
// The holders below bind the shared hook exactly as
// `use-composer-acp-sections.ts` does (sync, then split), minus the desktop's
// network reads, which play no part in any of the three.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

import { beforeEach, describe, expect, test } from "bun:test";
import {
	type AcpSectionsResult,
	type AcpSelectionStore,
	type AcpSessionConfig,
	type StreamedAcpControl,
	useAcpSections,
} from "@ryu/blocks/composer/composer-acp-sections.ts";
import {
	findFullAccessPick,
	splitApprovalSections,
} from "@ryu/blocks/composer/composer-approval-sections.ts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useAcpSelectionSync } from "@/components/agent-elements/input/use-acp-selection-sync.ts";
import {
	getAcpConfig,
	getAcpMode,
	getAcpModel,
	setAcpConfigValue,
	setAcpMode,
	setAcpModel,
	subscribeAcpSelections,
} from "@/src/lib/acp-selections.ts";
import { modelRoutingFieldsForInterface } from "@/src/lib/chat-routing.ts";
import type { InterfaceLevel } from "@/src/lib/interface-level.ts";

/** An agent with a dedicated permission mode set, as Claude Code has. */
const MODES_AGENT: AcpSessionConfig = {
	configOptions: [
		{
			category: "thought_level",
			currentValue: "medium",
			id: "thought_level",
			name: "Reasoning effort",
			options: [
				{ name: "Low", value: "low" },
				{ name: "Medium", value: "medium" },
				{ name: "High", value: "high" },
			],
			type: "select",
		},
	],
	models: null,
	modes: {
		availableModes: [
			{ id: "default", name: "Ask before edits" },
			{ id: "acceptEdits", name: "Accept edits" },
			{ id: "plan", name: "Plan" },
			{ id: "bypassPermissions", name: "Bypass permissions" },
		],
		currentModeId: "default",
	},
};

/** An agent whose access presets are a config option, as Codex has. */
const OPTION_AGENT: AcpSessionConfig = {
	configOptions: [
		{
			category: "mode",
			currentValue: "auto",
			id: "sandbox_mode",
			name: "Sandbox",
			options: [
				{ name: "Read Only", value: "read-only" },
				{ name: "Auto", value: "auto" },
				{ name: "Full Access", value: "danger-full-access" },
			],
			type: "select",
		},
		{
			category: "thought_level",
			currentValue: "medium",
			id: "thought_level",
			name: "Reasoning effort",
			options: [
				{ name: "Low", value: "low" },
				{ name: "High", value: "high" },
			],
			type: "select",
		},
	],
	models: null,
	modes: null,
};

const NO_OP = () => undefined;
const LEVELS: InterfaceLevel[] = ["expert", "simple"];

/** The store as the desktop hook bound it before the sync existed. */
const PLAIN_STORE: AcpSelectionStore = {
	getAcpConfig,
	getAcpMode,
	getAcpModel,
	setAcpConfigValue,
	setAcpMode,
	setAcpModel,
};

interface HolderProps {
	agentId: string;
	config: AcpSessionConfig;
	level?: InterfaceLevel;
	onResult: (result: AcpSectionsResult) => void;
	streamedControl?: StreamedAcpControl | null;
	streamedMode?: string | null;
	streamedModeKey?: string | null;
}

/** The shared hook as the desktop binds it now. */
function Holder({
	agentId,
	config,
	level = "expert",
	onResult,
	streamedControl,
	streamedMode,
	streamedModeKey,
}: HolderProps) {
	const sync = useAcpSelectionSync({
		agentId,
		configOptions: config.configOptions,
		streamedMode,
		streamedModeKey,
	});
	onResult(
		useAcpSections({
			acpSessionConfig: config,
			agentId,
			agents: [],
			engineModel: null,
			modelOptions: [],
			onEngineModelChange: NO_OP,
			preferSimpleApprovalDefaults: level === "simple",
			store: sync.store,
			streamedConfig: sync.streamedConfig,
			streamedControl,
			streamedMode: sync.streamedMode,
			streamedModeKey: sync.streamedModeKey,
		})
	);
	return null;
}

/** The shared hook as the desktop bound it before: no sync, the plain store. */
function BaselineHolder({ agentId, config, level, onResult }: HolderProps) {
	onResult(
		useAcpSections({
			acpSessionConfig: config,
			agentId,
			agents: [],
			engineModel: null,
			modelOptions: [],
			onEngineModelChange: NO_OP,
			preferSimpleApprovalDefaults: level === "simple",
			store: PLAIN_STORE,
		})
	);
	return null;
}

/** The routing fields of a turn, built the way `ChatPage.transport.ts` does. */
function requestFields(level: InterfaceLevel, result: AcpSectionsResult) {
	return modelRoutingFieldsForInterface(level, {
		acpConfig: result.acpOptionValues,
		acpMode: result.acpMode,
		acpModel: result.acpModel,
		model: null,
		simpleApprovalDefaults: result.simpleApprovalDefaults,
	});
}

interface Seen {
	current: AcpSectionsResult | null;
}

function latest(seen: Seen): AcpSectionsResult {
	if (!seen.current) {
		throw new Error("the holder has not rendered");
	}
	return seen.current;
}

function split(seen: Seen, config: AcpSessionConfig) {
	return splitApprovalSections(
		latest(seen).extraSections,
		config.configOptions
	);
}

async function mount(node: ReactNode) {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => root.render(node));
	return {
		rerender: (next: ReactNode) => act(async () => root.render(next)),
		unmount: async () => {
			await act(async () => root.unmount());
			container.remove();
		},
	};
}

/** Let the gathered config notices (a microtask) and their render settle. */
async function settle() {
	await act(async () => {
		await Promise.resolve();
	});
}

beforeEach(() => {
	localStorage.clear();
});

describe("the request of a turn", () => {
	for (const level of LEVELS) {
		test(`is unchanged for a stored mode pick at ${level}`, async () => {
			setAcpMode("agent-a", "bypassPermissions");
			setAcpConfigValue("agent-a", "thought_level", "high");
			const before: Seen = { current: null };
			const after: Seen = { current: null };
			const tree = await mount(
				<>
					<BaselineHolder
						agentId="agent-a"
						config={MODES_AGENT}
						level={level}
						onResult={(result) => {
							before.current = result;
						}}
					/>
					<Holder
						agentId="agent-a"
						config={MODES_AGENT}
						level={level}
						onResult={(result) => {
							after.current = result;
						}}
					/>
				</>
			);
			try {
				const sent = JSON.stringify(requestFields(level, latest(after)));
				expect(sent).toBe(JSON.stringify(requestFields(level, latest(before))));
				expect(sent).toBe(
					level === "expert"
						? '{"acp_mode":"bypassPermissions","acp_config":{"thought_level":"high"}}'
						: '{"acp_mode":"default"}'
				);
			} finally {
				await tree.unmount();
			}
		});

		test(`is unchanged for a stored access option at ${level}`, async () => {
			setAcpConfigValue("agent-b", "sandbox_mode", "danger-full-access");
			const before: Seen = { current: null };
			const after: Seen = { current: null };
			const tree = await mount(
				<>
					<BaselineHolder
						agentId="agent-b"
						config={OPTION_AGENT}
						level={level}
						onResult={(result) => {
							before.current = result;
						}}
					/>
					<Holder
						agentId="agent-b"
						config={OPTION_AGENT}
						level={level}
						onResult={(result) => {
							after.current = result;
						}}
					/>
				</>
			);
			try {
				const sent = JSON.stringify(requestFields(level, latest(after)));
				expect(sent).toBe(JSON.stringify(requestFields(level, latest(before))));
				expect(sent).toBe(
					level === "expert"
						? '{"acp_config":{"sandbox_mode":"danger-full-access"}}'
						: '{"acp_config":{"sandbox_mode":"auto"}}'
				);
			} finally {
				await tree.unmount();
			}
		});
	}
});

describe("the chat bar's half of the sections", () => {
	test("holds no Approval section for an agent with permission modes", async () => {
		const seen: Seen = { current: null };
		const tree = await mount(
			<Holder
				agentId="agent-a"
				config={MODES_AGENT}
				onResult={(result) => {
					seen.current = result;
				}}
			/>
		);
		try {
			const { approvalSections, tuningSections } = split(seen, MODES_AGENT);
			expect(approvalSections.map((section) => section.key)).toEqual([
				"approval",
			]);
			expect(tuningSections.map((section) => section.key)).toEqual([
				"cfg-thought_level",
			]);
		} finally {
			await tree.unmount();
		}
	});

	test("holds no approval-like option for an agent that has one", async () => {
		const seen: Seen = { current: null };
		const tree = await mount(
			<Holder
				agentId="agent-b"
				config={OPTION_AGENT}
				onResult={(result) => {
					seen.current = result;
				}}
			/>
		);
		try {
			const { approvalSections, tuningSections } = split(seen, OPTION_AGENT);
			expect(
				approvalSections
					.filter((section) => section.items.length > 0)
					.map((section) => section.key)
			).toEqual(["cfg-sandbox_mode"]);
			expect(tuningSections.map((section) => section.key)).toEqual([
				"cfg-thought_level",
			]);
		} finally {
			await tree.unmount();
		}
	});
});

describe("a pick made in another holder", () => {
	test("a mode picked in the editor is what the mounted chat sends next", async () => {
		setAcpModel("agent-a", "stored-model");
		const editor: Seen = { current: null };
		const chat: Seen = { current: null };
		const control: StreamedAcpControl = {
			agentId: "agent-a",
			key: "m1:0",
			model: "conversation-model",
		};
		const tree = await mount(
			<>
				<Holder
					agentId="agent-a"
					config={MODES_AGENT}
					onResult={(result) => {
						editor.current = result;
					}}
				/>
				<Holder
					agentId="agent-a"
					config={MODES_AGENT}
					onResult={(result) => {
						chat.current = result;
					}}
					streamedControl={control}
				/>
			</>
		);
		try {
			expect(latest(chat).acpMode).toBe("default");
			expect(latest(chat).acpModel).toBe("conversation-model");
			expect(
				findFullAccessPick(split(chat, MODES_AGENT).approvalSections)
			).toBeNull();

			const notices: string[] = [];
			const stop = subscribeAcpSelections((change) => {
				notices.push(`${change.agentId}:${change.configId}:${change.value}`);
			});
			await act(async () => {
				split(editor, MODES_AGENT).approvalSections[0]?.onChange(
					"bypassPermissions"
				);
			});
			await settle();
			stop();

			expect(getAcpMode("agent-a")).toBe("bypassPermissions");
			expect(latest(editor).acpMode).toBe("bypassPermissions");
			expect(latest(chat).acpMode).toBe("bypassPermissions");
			expect(requestFields("expert", latest(chat)).acp_mode).toBe(
				"bypassPermissions"
			);
			// The chat keeps the model its conversation was given: nothing re-seeded.
			expect(latest(chat).acpModel).toBe("conversation-model");
			// One write, one notice: adopting a value writes nothing new.
			expect(notices).toEqual(["agent-a:null:bypassPermissions"]);
			expect(
				findFullAccessPick(split(chat, MODES_AGENT).approvalSections)?.item.name
			).toBe("Bypass permissions");
		} finally {
			await tree.unmount();
		}
	});

	test("a mode the agent switched to in a chat shows in the editor", async () => {
		const editor: Seen = { current: null };
		const chat: Seen = { current: null };
		const holders = (streamedMode: string | null) => (
			<>
				<Holder
					agentId="agent-a"
					config={MODES_AGENT}
					onResult={(result) => {
						editor.current = result;
					}}
				/>
				<Holder
					agentId="agent-a"
					config={MODES_AGENT}
					onResult={(result) => {
						chat.current = result;
					}}
					streamedMode={streamedMode}
					streamedModeKey={streamedMode ? "m2:1" : null}
				/>
			</>
		);
		const tree = await mount(holders(null));
		try {
			await tree.rerender(holders("plan"));
			await settle();
			expect(getAcpMode("agent-a")).toBe("plan");
			expect(latest(chat).acpMode).toBe("plan");
			expect(split(editor, MODES_AGENT).approvalSections[0]?.value).toBe(
				"plan"
			);

			// A later pick in the editor wins over the stream part the chat still
			// holds, and a new stream part wins over that pick.
			await act(async () => {
				split(editor, MODES_AGENT).approvalSections[0]?.onChange("acceptEdits");
			});
			await settle();
			expect(latest(chat).acpMode).toBe("acceptEdits");
		} finally {
			await tree.unmount();
		}
	});

	test("an access option syncs, and reasoning effort does not", async () => {
		const editor: Seen = { current: null };
		const chat: Seen = { current: null };
		const tree = await mount(
			<>
				<Holder
					agentId="agent-b"
					config={OPTION_AGENT}
					onResult={(result) => {
						editor.current = result;
					}}
				/>
				<Holder
					agentId="agent-b"
					config={OPTION_AGENT}
					onResult={(result) => {
						chat.current = result;
					}}
				/>
			</>
		);
		try {
			const sandbox = split(editor, OPTION_AGENT).approvalSections.find(
				(section) => section.key === "cfg-sandbox_mode"
			);
			await act(async () => {
				sandbox?.onChange("read-only");
			});
			await settle();
			expect(latest(chat).acpOptionValues.sandbox_mode).toBe("read-only");
			expect(requestFields("expert", latest(chat)).acp_config).toEqual({
				sandbox_mode: "read-only",
			});

			const effort = split(editor, OPTION_AGENT).tuningSections.find(
				(section) => section.key === "cfg-thought_level"
			);
			await act(async () => {
				effort?.onChange("high");
			});
			await settle();
			expect(latest(editor).acpOptionValues.thought_level).toBe("high");
			expect(latest(chat).acpOptionValues.thought_level).toBeUndefined();
		} finally {
			await tree.unmount();
		}
	});

	test("a pick for another agent is not adopted", async () => {
		const chat: Seen = { current: null };
		const tree = await mount(
			<Holder
				agentId="agent-a"
				config={MODES_AGENT}
				onResult={(result) => {
					chat.current = result;
				}}
			/>
		);
		try {
			await act(async () => {
				setAcpMode("agent-z", "bypassPermissions");
			});
			await settle();
			expect(latest(chat).acpMode).toBe("default");
			expect(getAcpMode("agent-a")).toBeNull();
		} finally {
			await tree.unmount();
		}
	});
});
