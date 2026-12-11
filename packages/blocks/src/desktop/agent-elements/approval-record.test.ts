import { describe, expect, test } from "bun:test";
import {
	type ApprovalLiveView,
	type ApprovalRecord,
	type ApprovalRequest,
	approvalAsk,
	approvalAskSubject,
	approvalCardAt,
	approvalCardState,
	approvalI18n,
	readApprovalPrompt,
	readApprovalRecord,
} from "./approval-record.ts";

const OPTIONS = [
	{ kind: "allow_once", name: "Allow once", optionId: "once" },
	{ kind: "allow_always", name: "Always allow", optionId: "always" },
	{ kind: "reject_once", name: "Deny", optionId: "no" },
];

function prompt(requestId: string, extra: Record<string, unknown> = {}) {
	return {
		data: {
			options: OPTIONS,
			requestId,
			toolCall: { kind: "execute", title: "Run ls" },
			...extra,
		},
		type: "data-ryu-permission",
	};
}

function record(
	requestId: string,
	status: string,
	extra: Record<string, unknown> = {}
) {
	return {
		data: {
			options: OPTIONS,
			requestId,
			status,
			toolCall: { kind: "execute", title: "Run ls" },
			...extra,
		},
		type: "data-ryu-permission-result",
	};
}

const REQUEST: ApprovalRequest = {
	options: OPTIONS,
	requestId: "perm-1",
	toolCall: {},
};

function stored(
	status: ApprovalRecord["status"],
	optionKind: string | null = null
): ApprovalRecord {
	return { ...REQUEST, optionKind, status };
}

const IDLE: ApprovalLiveView = {
	active: false,
	answer: undefined,
	streaming: false,
};

describe("reading the two parts", () => {
	test("a prompt keeps its id, its options and its tool call", () => {
		const read = readApprovalPrompt(prompt("perm-1"));
		expect(read?.requestId).toBe("perm-1");
		expect(read?.options.map((option) => option.optionId)).toEqual([
			"once",
			"always",
			"no",
		]);
		expect(read?.toolCall).toEqual({ kind: "execute", title: "Run ls" });
	});

	test("a part of another type, or with no request id, is not a prompt", () => {
		expect(readApprovalPrompt({ text: "hi", type: "text" })).toBeNull();
		expect(readApprovalPrompt(prompt(""))).toBeNull();
		expect(readApprovalPrompt({ type: "data-ryu-permission" })).toBeNull();
		expect(readApprovalPrompt(null)).toBeNull();
		expect(readApprovalPrompt(record("perm-1", "approved"))).toBeNull();
	});

	test("a phone action prompt gets no transcript card", () => {
		expect(
			readApprovalPrompt(prompt("perm-dev-1", { device: { app: "home" } }))
		).toBeNull();
	});

	test("options with no id are dropped, a missing name falls back to the id", () => {
		const read = readApprovalPrompt(
			prompt("perm-1", {
				options: [{ kind: "allow_once" }, { optionId: "x" }, "nonsense"],
			})
		);
		expect(read?.options).toEqual([{ kind: "", name: "x", optionId: "x" }]);
	});

	test("a record keeps Core's status and the chosen option's kind", () => {
		const read = readApprovalRecord(
			record("perm-2", "approved", { optionKind: "allow_always" })
		);
		expect(read?.status).toBe("approved");
		expect(read?.optionKind).toBe("allow_always");
		expect(readApprovalRecord(record("perm-2", "pending"))?.optionKind).toBe(
			null
		);
	});

	test("a record with a status Core does not use is ignored", () => {
		expect(readApprovalRecord(record("perm-2", "maybe"))).toBeNull();
		expect(readApprovalRecord(prompt("perm-2"))).toBeNull();
	});
});

describe("one card per request in a message", () => {
	test("while the turn runs the prompt draws and takes the record's outcome", () => {
		const parts = [
			{ text: "Let me check.", type: "text" },
			prompt("perm-1"),
			record("perm-1", "rejected"),
		];
		expect(approvalCardAt(parts, 0)).toBeNull();
		const card = approvalCardAt(parts, 1);
		expect(card?.request.requestId).toBe("perm-1");
		expect(card?.record?.status).toBe("rejected");
		expect(approvalCardAt(parts, 2)).toBeNull();
	});

	test("a prompt with no record yet draws with no outcome", () => {
		const card = approvalCardAt([prompt("perm-1")], 0);
		expect(card?.record).toBeNull();
	});

	test("after a reload the stored record draws on its own", () => {
		const parts = [record("perm-1", "approved"), record("perm-2", "pending")];
		expect(approvalCardAt(parts, 0)?.record?.status).toBe("approved");
		expect(approvalCardAt(parts, 1)?.record?.status).toBe("pending");
	});

	test("a request never draws twice", () => {
		const twoRecords = [
			record("perm-1", "pending"),
			record("perm-1", "approved"),
		];
		expect(approvalCardAt(twoRecords, 0)).toBeNull();
		expect(approvalCardAt(twoRecords, 1)?.record?.status).toBe("approved");

		const twoPrompts = [prompt("perm-1"), prompt("perm-1")];
		expect(approvalCardAt(twoPrompts, 0)).not.toBeNull();
		expect(approvalCardAt(twoPrompts, 1)).toBeNull();
	});

	test("requests are paired by id, not by position", () => {
		const parts = [
			prompt("perm-1"),
			prompt("perm-2"),
			record("perm-2", "expired"),
		];
		expect(approvalCardAt(parts, 0)?.record).toBeNull();
		expect(approvalCardAt(parts, 1)?.record?.status).toBe("expired");
	});
});

describe("what the request asks for", () => {
	test("a command is read from the input, inline or under fields", () => {
		expect(
			approvalAsk({ kind: "execute", rawInput: { command: "ls -la" } }).command
		).toBe("ls -la");
		expect(
			approvalAsk({ fields: { rawInput: { cmd: "make test" } } }).command
		).toBe("make test");
		expect(
			approvalAsk({ rawInput: { command: ["git", "status"] } }).command
		).toBe("git status");
		expect(approvalAsk({ rawInput: { command: ["git", 2] } }).command).toBe(
			null
		);
	});

	test("paths come from the locations and the input, each once", () => {
		const ask = approvalAsk({
			fields: {
				kind: "edit",
				locations: [{ line: 3, path: "notes.md" }, { path: "todo.md" }],
				rawInput: { file_path: "notes.md", path: "src/app.ts" },
				title: "  Edit notes.md  ",
			},
		});
		expect(ask.paths).toEqual(["notes.md", "todo.md", "src/app.ts"]);
		expect(ask.kind).toBe("edit");
		expect(ask.title).toBe("Edit notes.md");
		expect(ask.command).toBeNull();
	});

	test("inline fields win over nested ones", () => {
		const ask = approvalAsk({
			fields: { kind: "other", title: "something else" },
			kind: "execute",
			title: "configure itself",
		});
		expect(ask.title).toBe("configure itself");
		expect(ask.kind).toBe("execute");
	});

	test("a record whose input Core dropped says so", () => {
		expect(approvalAsk({ inputTruncated: true }).inputTruncated).toBe(true);
		expect(approvalAsk({}).inputTruncated).toBe(false);
	});

	test("anything that is not a tool call reads as an empty request", () => {
		for (const value of [null, undefined, "x", 4, []]) {
			expect(approvalAsk(value)).toEqual({
				command: null,
				inputTruncated: false,
				kind: null,
				paths: [],
				title: null,
			});
		}
	});

	test("the heading follows the command, then the kind", () => {
		expect(approvalAskSubject(approvalAsk({ kind: "execute" }))).toBe(
			"command"
		);
		expect(
			approvalAskSubject(approvalAsk({ rawInput: { command: "ls" } }))
		).toBe("command");
		for (const kind of ["edit", "delete", "move"]) {
			expect(approvalAskSubject(approvalAsk({ kind }))).toBe("files");
		}
		expect(approvalAskSubject(approvalAsk({ kind: "fetch" }))).toBe("other");
		expect(approvalAskSubject(approvalAsk({}))).toBe("other");
	});
});

describe("the state a card shows", () => {
	test("Core's outcome wins over everything the window knows", () => {
		const live = { active: true, answer: "no", streaming: true };
		expect(
			approvalCardState(REQUEST, stored("approved", "allow_once"), live)
		).toBe("allowed");
		expect(
			approvalCardState(REQUEST, stored("approved", "allow_always"), live)
		).toBe("always_allowed");
		expect(approvalCardState(REQUEST, stored("approved"), live)).toBe(
			"allowed"
		);
		expect(approvalCardState(REQUEST, stored("rejected"), live)).toBe("denied");
		expect(approvalCardState(REQUEST, stored("expired"), live)).toBe("expired");
		expect(approvalCardState(REQUEST, stored("cancelled"), live)).toBe(
			"unanswered"
		);
	});

	test("an open request the host can answer has its buttons", () => {
		for (const held of [null, stored("pending")]) {
			expect(approvalCardState(REQUEST, held, { ...IDLE, active: true })).toBe(
				"pending"
			);
		}
	});

	test("this window's own answer shows before Core's record arrives", () => {
		const answered = (answer: string | null) =>
			approvalCardState(REQUEST, null, { ...IDLE, answer, streaming: true });
		expect(answered("once")).toBe("allowed");
		expect(answered("always")).toBe("always_allowed");
		expect(answered("no")).toBe("denied");
		expect(answered(null)).toBe("denied");
		expect(answered("not-offered")).toBe("denied");
	});

	test("an open request this surface cannot answer is waiting", () => {
		expect(approvalCardState(REQUEST, null, { ...IDLE, streaming: true })).toBe(
			"waiting"
		);
		expect(
			approvalCardState(REQUEST, stored("pending"), {
				...IDLE,
				streaming: true,
			})
		).toBe("waiting");
	});

	test("a request still open when the turn ended has no answer recorded", () => {
		expect(approvalCardState(REQUEST, stored("pending"), IDLE)).toBe(
			"unanswered"
		);
		expect(approvalCardState(REQUEST, null, IDLE)).toBe("unanswered");
	});
});

describe("Core's localized text", () => {
	const tl = (source: string, values?: Record<string, string | number>) =>
		`[${source}|${JSON.stringify(values ?? {})}]`;

	test("the title and the option labels are rendered through the catalog", () => {
		const i18n = approvalI18n(
			{
				i18n: {
					options: {
						allow_once: { args: {}, message: "Allow once" },
						bad: { message: 7 },
					},
					title: { args: { name: "Notes" }, message: "Change {name}" },
				},
			},
			tl
		);
		expect(i18n?.title).toBe('[Change {name}|{"name":"Notes"}]');
		expect(i18n?.optionLabels.get("allow_once")).toBe("[Allow once|{}]");
		expect(i18n?.optionLabels.has("bad")).toBe(false);
	});

	test("a prompt with no usable title has no localized text", () => {
		expect(approvalI18n({ title: "Run ls" }, tl)).toBeNull();
		expect(approvalI18n({ i18n: { title: { message: "" } } }, tl)).toBeNull();
		expect(
			approvalI18n(
				{ i18n: { title: { args: { nested: {} }, message: "Do {nested}" } } },
				tl
			)
		).toBeNull();
		expect(approvalI18n(null, tl)).toBeNull();
	});
});
