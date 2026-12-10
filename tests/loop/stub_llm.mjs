#!/usr/bin/env node
// Stub OpenAI-compatible model server for the Ryu loop test. Plain Node 20.
//
// Listens on 127.0.0.1 only. GET /v1/models lists one model; POST
// /v1/chat/completions answers "LOOP-OK <first 20 chars of the last user
// message>", as server-sent events when the request asks for a stream and as
// one JSON body otherwise. It logs method and path only, never a header, so a
// bearer never lands in the log.
//
// Usage: node tests/loop/stub_llm.mjs [port]   (default 18999)
import { createServer } from "node:http";

const MODEL = "loop-stub";
const port = Number.parseInt(process.argv[2] ?? "18999", 10);

function lastUserText(messages) {
	for (const message of [...(Array.isArray(messages) ? messages : [])].reverse()) {
		if (message?.role !== "user") {
			continue;
		}
		if (typeof message.content === "string") {
			return message.content;
		}
		if (Array.isArray(message.content)) {
			return message.content
				.filter((part) => typeof part?.text === "string")
				.map((part) => part.text)
				.join(" ");
		}
	}
	return "";
}

function sendJson(response, status, body) {
	const data = JSON.stringify(body);
	response.writeHead(status, {
		"content-type": "application/json",
		"content-length": Buffer.byteLength(data),
	});
	response.end(data);
}

function chunk(model, created, delta, finish = null) {
	return {
		id: "chatcmpl-loop",
		object: "chat.completion.chunk",
		created,
		model,
		choices: [{ index: 0, delta, finish_reason: finish }],
	};
}

function complete(request, response) {
	const text = `LOOP-OK ${lastUserText(request.messages).slice(0, 20)}`;
	const model = request.model || MODEL;
	const created = Math.floor(Date.now() / 1000);
	if (request.stream) {
		response.writeHead(200, {
			"content-type": "text/event-stream",
			"cache-control": "no-cache",
			connection: "close",
		});
		const events = [
			chunk(model, created, { role: "assistant", content: "" }),
			chunk(model, created, { content: text }),
			chunk(model, created, {}, "stop"),
		];
		for (const event of events) {
			response.write(`data: ${JSON.stringify(event)}\n\n`);
		}
		response.end("data: [DONE]\n\n");
		return;
	}
	sendJson(response, 200, {
		id: "chatcmpl-loop",
		object: "chat.completion",
		created,
		model,
		choices: [
			{
				index: 0,
				message: { role: "assistant", content: text },
				finish_reason: "stop",
			},
		],
		usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
	});
}

const server = createServer((request, response) => {
	const path = (request.url ?? "/").split("?")[0].replace(/\/$/, "");
	process.stderr.write(`stub_llm ${request.method} ${path}\n`);
	if (request.method === "GET") {
		if (path === "/v1/models" || path === "/models") {
			sendJson(response, 200, {
				object: "list",
				data: [{ id: MODEL, object: "model", created: 0, owned_by: "loop" }],
			});
		} else if (path === "" || path === "/health" || path === "/v1/health") {
			sendJson(response, 200, { ok: true });
		} else {
			sendJson(response, 404, { error: { message: "not found" } });
		}
		return;
	}
	if (path !== "/v1/chat/completions" && path !== "/chat/completions") {
		sendJson(response, 404, { error: { message: "not found" } });
		return;
	}
	let raw = "";
	request.setEncoding("utf8");
	request.on("data", (piece) => {
		raw += piece;
	});
	request.on("end", () => {
		let body;
		try {
			body = JSON.parse(raw || "{}");
		} catch {
			sendJson(response, 400, { error: { message: "invalid JSON" } });
			return;
		}
		complete(body, response);
	});
});

server.listen(port, "127.0.0.1", () => {
	process.stderr.write(`stub_llm listening on 127.0.0.1:${port}\n`);
});
