import { expect, test } from "bun:test";
import {
	HOME_PROVIDERS,
	PROVIDERS,
	providerHomePath,
	providerLabel,
} from "./AgentSyncSections-providers.ts";

function homeProvider(value: string) {
	const provider = HOME_PROVIDERS.find((entry) => entry.value === value);
	if (!provider) {
		throw new Error(`no home provider ${value}`);
	}
	return provider;
}

test("one-click scans point at the Hermes home of the node's platform", () => {
	const hermes = homeProvider("hermes");
	expect(providerHomePath("C:\\Users\\ada", hermes)).toBe(
		"C:\\Users\\ada\\AppData\\Local\\hermes"
	);
	expect(providerHomePath("/Users/ada", hermes)).toBe("/Users/ada/.hermes");
	expect(providerHomePath("/home/ada", hermes)).toBe("/home/ada/.hermes");
});

test("other providers keep their dot folder on every platform", () => {
	expect(providerHomePath("C:\\Users\\ada", homeProvider("claude"))).toBe(
		"C:\\Users\\ada\\.claude"
	);
	expect(providerHomePath("/home/ada", homeProvider("openclaw"))).toBe(
		"/home/ada/.openclaw"
	);
});

test("the provider list offers neither framework, and other reads as a folder", () => {
	// Mastra and LangChain are frameworks, not import sources.
	expect(PROVIDERS.map((entry) => entry.label)).toEqual([
		"Claude",
		"Codex",
		"Cursor",
		"OpenClaw",
		"Hermes",
		"ChatGPT",
		"Claude.ai",
		"Muse",
		"Dots",
	]);
	expect(providerLabel("other")).toBe("Folder");
	expect(providerLabel("persona")).toBe("Dots");
});
