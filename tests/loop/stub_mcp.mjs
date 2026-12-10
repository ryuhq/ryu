#!/usr/bin/env node
// Stub stdio MCP server for the Ryu loop test. Plain Node 20.
//
// It speaks newline-delimited JSON-RPC 2.0 on stdin and stdout (the MCP stdio
// transport) and opens no network socket. It has one tool, `loop_echo`, which
// returns "LOOP-ECHO <text>", so the test can see that a call went through Core
// to the server and back.
//
// Usage (Core starts it): node tests/loop/stub_mcp.mjs
import { createInterface } from "node:readline";

const PROTOCOL_VERSION = "2024-11-05";
const TOOL = {
	name: "loop_echo",
	description: "Echo the given text back. Used by the Ryu loop test.",
	inputSchema: {
		type: "object",
		properties: { text: { type: "string", description: "Text to echo" } },
		required: ["text"],
	},
	// Core refuses an agent a tool whose effect it cannot tell; the hint says
	// this one only reads, as a real read-only connector declares.
	annotations: { readOnlyHint: true },
};

class RpcError extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

function resultFor(method, params) {
	switch (method) {
		case "initialize":
			return {
				protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
				capabilities: { tools: { listChanged: false } },
				serverInfo: { name: "ryu-loop-stub", version: "1.0.0" },
			};
		case "ping":
			return {};
		case "tools/list":
			return { tools: [TOOL] };
		case "tools/call": {
			if (params?.name !== TOOL.name) {
				throw new RpcError(-32_602, `unknown tool: ${params?.name}`);
			}
			const text = String(params?.arguments?.text ?? "");
			return { content: [{ type: "text", text: `LOOP-ECHO ${text}` }], isError: false };
		}
		case "resources/list":
			return { resources: [] };
		case "prompts/list":
			return { prompts: [] };
		default:
			throw new RpcError(-32_601, `method not found: ${method}`);
	}
}

function send(message) {
	process.stdout.write(`${JSON.stringify(message)}\n`);
}

const lines = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
lines.on("line", (line) => {
	if (!line.trim()) {
		return;
	}
	let request;
	try {
		request = JSON.parse(line);
	} catch {
		send({ jsonrpc: "2.0", id: null, error: { code: -32_700, message: "parse error" } });
		return;
	}
	// A notification (no id), such as notifications/initialized, gets no reply.
	if (request === null || typeof request !== "object" || !("id" in request)) {
		return;
	}
	try {
		send({ jsonrpc: "2.0", id: request.id, result: resultFor(request.method, request.params) });
	} catch (error) {
		const code = error instanceof RpcError ? error.code : -32_603;
		send({ jsonrpc: "2.0", id: request.id, error: { code, message: String(error.message) } });
	}
});
