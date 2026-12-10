import { expect, mock, test } from "bun:test";

let selection = { agent_id: "", model: "" };
let activeModel: () => Promise<{ active: string; default: string }> = () =>
	Promise.resolve({ active: "", default: "" });
let agents: () => Promise<{ id: string; model?: string }[]> = () =>
	Promise.resolve([]);

mock.module("@/src/lib/api/preferences.ts", () => ({
	getLaneAgentSelection: () => Promise.resolve(selection),
	isAgentSelectionEmpty: (value: { agent_id: string; model: string }) =>
		!(value.agent_id.trim() || value.model.trim()),
}));
mock.module("@/src/lib/api/models.ts", () => ({
	getActiveModel: () => activeModel(),
}));
mock.module("@/src/lib/api/agents.ts", () => ({
	fetchAgents: () => agents(),
}));

const { resolveNodeDefaultModel } = await import("./useNodeDefaultModel.ts");
const target = { url: "http://node.test", token: null, userJwt: null };

test("a failed active-model read rejects instead of claiming no default model", async () => {
	selection = { agent_id: "", model: "" };
	activeModel = () => Promise.reject(new Error("active model unavailable"));

	await expect(resolveNodeDefaultModel(target)).rejects.toThrow(
		"active model unavailable"
	);
});

test("a node that serves no model still resolves to a blank default", async () => {
	selection = { agent_id: "", model: "" };
	activeModel = () => Promise.resolve({ active: "", default: "" });

	expect(await resolveNodeDefaultModel(target)).toEqual({ model: "" });
});

test("a failed agent list rejects instead of blanking the agent's model", async () => {
	selection = { agent_id: "agent-1", model: "" };
	agents = () => Promise.reject(new Error("agents unavailable"));

	await expect(resolveNodeDefaultModel(target)).rejects.toThrow(
		"agents unavailable"
	);
});
