// apps/desktop/src/lib/acp-selections.test.ts
//
// Tests for the per-agent ACP selection persistence (permission mode, model,
// and nested config-option values). These are localStorage-backed "last used"
// hints keyed by agent id; the load-bearing behaviour is per-agent isolation
// (writing agent A never leaks into agent B), null-agent guards, and graceful
// fallback to empty/null on corrupt or missing storage.
//
// A real DOM (localStorage) is required; register happy-dom before importing.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

// happy-dom registers one global DOM per process; several files register it in
// a single `bun test` run, so guard against the "already registered" throw.
// `isRegistered` is the registrator's OWN state, and it is the only thing
// `register()` actually checks before throwing. The previous guard tested
// `globalThis.window`, which is a different question: bun runs every file in this
// package in ONE process, so the registrator module, and its private
// `#registered` flag, is shared across files while `globalThis.window` is not a
// reliable proxy for it. The result was "Happy DOM has already been globally
// registered" thrown from whichever file happened to be evaluated second,
// failing 25 tests across 9 files that all pass individually.
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { beforeEach, describe, expect, test } from "bun:test";
import {
	type AcpSelectionChange,
	getAcpConfig,
	getAcpMode,
	getAcpModel,
	setAcpConfigValue,
	setAcpMode,
	setAcpModel,
	subscribeAcpSelections,
} from "./acp-selections.ts";

beforeEach(() => {
	localStorage.clear();
});

describe("acp mode + model persistence", () => {
	test("round-trips a mode per agent", () => {
		setAcpMode("agent-a", "plan");
		expect(getAcpMode("agent-a")).toBe("plan");
	});

	test("round-trips a model per agent", () => {
		setAcpModel("agent-a", "opus");
		expect(getAcpModel("agent-a")).toBe("opus");
	});

	test("keeps agents isolated from one another", () => {
		setAcpMode("agent-a", "plan");
		setAcpMode("agent-b", "auto");
		expect(getAcpMode("agent-a")).toBe("plan");
		expect(getAcpMode("agent-b")).toBe("auto");
	});

	test("returns null for an unknown agent and for a null agent id", () => {
		expect(getAcpMode("never-set")).toBeNull();
		expect(getAcpMode(null)).toBeNull();
		expect(getAcpModel(null)).toBeNull();
	});

	test("overwrites an existing selection in place", () => {
		setAcpModel("agent-a", "sonnet");
		setAcpModel("agent-a", "opus");
		expect(getAcpModel("agent-a")).toBe("opus");
	});

	test("recovers null from a corrupt stored blob", () => {
		localStorage.setItem("ryu_acp_mode", "{not json");
		expect(getAcpMode("agent-a")).toBeNull();
	});
});

describe("acp nested config values", () => {
	test("stores config values as a nested per-agent map", () => {
		setAcpConfigValue("agent-a", "reasoning", "high");
		expect(getAcpConfig("agent-a")).toEqual({ reasoning: "high" });
	});

	test("merges a second config key without clobbering the first", () => {
		setAcpConfigValue("agent-a", "reasoning", "high");
		setAcpConfigValue("agent-a", "verbosity", "low");
		expect(getAcpConfig("agent-a")).toEqual({
			reasoning: "high",
			verbosity: "low",
		});
	});

	test("keeps config maps isolated across agents", () => {
		setAcpConfigValue("agent-a", "reasoning", "high");
		setAcpConfigValue("agent-b", "reasoning", "low");
		expect(getAcpConfig("agent-a")).toEqual({ reasoning: "high" });
		expect(getAcpConfig("agent-b")).toEqual({ reasoning: "low" });
	});

	test("returns {} for an unset agent, a null id, and corrupt storage", () => {
		expect(getAcpConfig("never-set")).toEqual({});
		expect(getAcpConfig(null)).toEqual({});
		localStorage.setItem("ryu_acp_config", "{bad");
		expect(getAcpConfig("agent-a")).toEqual({});
	});
});

describe("change notices", () => {
	function listen() {
		const seen: AcpSelectionChange[] = [];
		const stop = subscribeAcpSelections((change) => seen.push(change));
		return { seen, stop };
	}

	test("a new mode is announced once, with who wrote it", () => {
		const { seen, stop } = listen();
		const editor = {};
		setAcpMode("agent-a", "plan", editor);
		stop();
		expect(seen).toEqual([
			{ agentId: "agent-a", configId: null, origin: editor, value: "plan" },
		]);
		expect(seen[0]?.origin).toBe(editor);
	});

	test("writing the value already stored announces nothing", () => {
		setAcpMode("agent-a", "plan");
		setAcpConfigValue("agent-a", "sandbox_mode", "auto");
		const { seen, stop } = listen();
		setAcpMode("agent-a", "plan");
		setAcpConfigValue("agent-a", "sandbox_mode", "auto");
		stop();
		expect(seen).toEqual([]);
	});

	test("a new config value names its option", () => {
		const { seen, stop } = listen();
		setAcpConfigValue("agent-a", "sandbox_mode", "read-only");
		stop();
		expect(seen).toEqual([
			{
				agentId: "agent-a",
				configId: "sandbox_mode",
				origin: null,
				value: "read-only",
			},
		]);
	});

	test("the model pick announces nothing", () => {
		const { seen, stop } = listen();
		setAcpModel("agent-a", "opus");
		stop();
		expect(seen).toEqual([]);
	});

	test("nothing is heard after unsubscribing", () => {
		const { seen, stop } = listen();
		stop();
		setAcpMode("agent-a", "plan");
		expect(seen).toEqual([]);
	});

	test("a write made in another window is read off the storage event", () => {
		const { seen, stop } = listen();
		window.dispatchEvent(
			new StorageEvent("storage", {
				key: "ryu_acp_mode",
				newValue: JSON.stringify({ "agent-a": "plan", "agent-b": "auto" }),
				oldValue: JSON.stringify({ "agent-b": "auto" }),
			})
		);
		window.dispatchEvent(
			new StorageEvent("storage", {
				key: "ryu_acp_config",
				newValue: JSON.stringify({
					"agent-a": { effort: "high", sandbox_mode: "read-only" },
				}),
				oldValue: JSON.stringify({ "agent-a": { effort: "high" } }),
			})
		);
		window.dispatchEvent(
			new StorageEvent("storage", { key: "ryu_acp_model", newValue: "{}" })
		);
		stop();
		expect(seen).toEqual([
			{ agentId: "agent-a", configId: null, origin: null, value: "plan" },
			{
				agentId: "agent-a",
				configId: "sandbox_mode",
				origin: null,
				value: "read-only",
			},
		]);
	});

	test("a corrupt value in a storage event announces nothing", () => {
		const { seen, stop } = listen();
		window.dispatchEvent(
			new StorageEvent("storage", { key: "ryu_acp_mode", newValue: "{bad" })
		);
		stop();
		expect(seen).toEqual([]);
	});
});
