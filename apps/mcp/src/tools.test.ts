import { expect, test } from "bun:test";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { registerRyuTools } from "./tools.ts";

type Handler = (input: Record<string, unknown>) => Promise<CallToolResult>;

test("a tool result is compact JSON, with no indentation for the host to pay for", async () => {
	const tools = new Map<string, Handler>();
	const server = {
		registerTool: (name: string, _config: unknown, handler: Handler) => {
			tools.set(name, handler);
		},
	} as unknown as McpServer;
	const paths: string[] = [];
	registerRyuTools(server, {
		fetch: (input) => {
			paths.push(new URL(String(input)).pathname);
			return Promise.resolve(Response.json({ status: "ok" }));
		},
		token: "node",
		url: "https://node.example.test",
	});
	const result = await tools.get("ryu_health")?.({});
	expect(paths).toEqual(["/api/health"]);
	expect(result?.isError).toBeUndefined();
	expect(result?.content).toEqual([{ type: "text", text: '{"status":"ok"}' }]);
});
