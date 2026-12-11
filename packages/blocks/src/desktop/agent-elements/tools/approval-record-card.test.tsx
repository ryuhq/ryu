import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ApprovalCardState, ApprovalRequest } from "../approval-record.ts";

const registeredDom = globalThis.document === undefined;
if (registeredDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
afterAll(async () => {
	if (registeredDom) {
		await GlobalRegistrator.unregister();
	}
});

const { ApprovalRecordCard } = await import("./approval-record-card.tsx");

const OPTIONS = [
	{ kind: "allow_once", name: "Allow once", optionId: "once" },
	{ kind: "allow_always", name: "Always allow", optionId: "always" },
	{ kind: "reject_once", name: "Reject", optionId: "no" },
	{ kind: "reject_always", name: "Never allow", optionId: "never" },
];

const COMMAND_REQUEST: ApprovalRequest = {
	options: OPTIONS,
	requestId: "perm-1",
	toolCall: {
		kind: "execute",
		rawInput: { command: "rm -rf build", cwd: "/work/app" },
		title: "remove the build folder",
	},
};

const EDIT_REQUEST: ApprovalRequest = {
	options: OPTIONS,
	requestId: "perm-2",
	toolCall: {
		fields: {
			kind: "edit",
			locations: [{ path: "src/app.ts" }, { path: "src/app.test.ts" }],
			title: "Edit two files",
		},
	},
};

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
	act(() => root?.unmount());
	host?.remove();
	root = null;
	host = null;
});

function render(node: React.ReactNode): HTMLElement {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	act(() => root?.render(node));
	return host;
}

function card(container: HTMLElement): HTMLElement {
	const element = container.querySelector<HTMLElement>(
		'[data-testid="approval-record-card"]'
	);
	if (!element) {
		throw new Error("no approval card");
	}
	return element;
}

function stateText(container: HTMLElement): string {
	return (
		container
			.querySelector('[data-testid="approval-record-state"]')
			?.textContent?.trim() ?? ""
	);
}

function buttons(container: HTMLElement): HTMLButtonElement[] {
	return [...container.querySelectorAll("button")];
}

describe("ApprovalRecordCard", () => {
	test("an open request shows what is asked and every option Core offers", () => {
		const chosen: (string | null)[] = [];
		const container = render(
			<ApprovalRecordCard
				callDetail={<code data-testid="host-call">rm -rf build</code>}
				onRespond={(optionId) => chosen.push(optionId)}
				request={COMMAND_REQUEST}
				state="pending"
			/>
		);
		expect(card(container).dataset.state).toBe("pending");
		expect(card(container).getAttribute("aria-label")).toBe("Run a command");
		expect(container.textContent).toContain("remove the build folder");
		// The host's view of the call stands in place of the card's own block.
		expect(
			container.querySelector('[data-testid="host-call"]')?.textContent
		).toBe("rm -rf build");
		expect(container.querySelector("pre")).toBeNull();
		expect(stateText(container)).toBe("Approval required");
		expect(
			buttons(container).map((button) => button.textContent?.trim())
		).toEqual(["Allow once", "Always allow", "Reject", "Never allow"]);

		act(() => buttons(container)[1]?.click());
		act(() => buttons(container)[2]?.click());
		expect(chosen).toEqual(["always", "no"]);
	});

	test("a file change lists the files it names", () => {
		const container = render(
			<ApprovalRecordCard request={EDIT_REQUEST} state="waiting" />
		);
		expect(card(container).getAttribute("aria-label")).toBe("Change files");
		expect(
			[...container.querySelectorAll("li")].map((item) => item.textContent)
		).toEqual(["src/app.ts", "src/app.test.ts"]);
		expect(container.querySelector("pre")).toBeNull();
	});

	test("any other request is a permission request", () => {
		const container = render(
			<ApprovalRecordCard
				request={{ options: [], requestId: "perm-3", toolCall: null }}
				state="waiting"
			/>
		);
		expect(card(container).getAttribute("aria-label")).toBe(
			"Permission request"
		);
	});

	const SETTLED: [ApprovalCardState, string][] = [
		["waiting", "Waiting for an answer"],
		["allowed", "Allowed"],
		["always_allowed", "Always allowed"],
		["denied", "Denied"],
		["expired", "Expired"],
		["unanswered", "No answer recorded"],
	];
	for (const [state, label] of SETTLED) {
		test(`a card that is ${state} says "${label}" and has no buttons`, () => {
			const chosen: (string | null)[] = [];
			const container = render(
				<ApprovalRecordCard
					onRespond={(optionId) => chosen.push(optionId)}
					request={COMMAND_REQUEST}
					state={state}
				/>
			);
			expect(card(container).dataset.state).toBe(state);
			expect(stateText(container)).toBe(label);
			expect(buttons(container)).toHaveLength(0);
			// The request stays readable after it is closed.
			expect(container.querySelector("pre")?.textContent).toBe("rm -rf build");
			expect(chosen).toEqual([]);
		});
	}

	test("an open request has no buttons without the host's view of the call", () => {
		const chosen: (string | null)[] = [];
		const container = render(
			<ApprovalRecordCard
				onRespond={(optionId) => chosen.push(optionId)}
				request={COMMAND_REQUEST}
				state="pending"
			/>
		);
		expect(stateText(container)).toBe("Approval required");
		expect(buttons(container)).toHaveLength(0);
		// The card's own short form still names the command.
		expect(container.querySelector("pre")?.textContent).toBe("rm -rf build");
		expect(chosen).toEqual([]);
	});

	test("an open request with no way to answer has no buttons", () => {
		const container = render(
			<ApprovalRecordCard request={COMMAND_REQUEST} state="pending" />
		);
		expect(stateText(container)).toBe("Approval required");
		expect(buttons(container)).toHaveLength(0);
	});

	test("Ryu's own prompt uses Core's localized title and labels", () => {
		const container = render(
			<ApprovalRecordCard
				callDetail={<span />}
				onRespond={() => undefined}
				request={{
					options: [
						{ kind: "allow_once", name: "allow", optionId: "allow_once" },
						{ kind: "reject_once", name: "reject", optionId: "reject_once" },
					],
					requestId: "perm-4",
					toolCall: {
						i18n: {
							options: {
								allow_once: { args: {}, message: "Allow once" },
							},
							title: {
								args: { name: "Notes" },
								message: "Change the agent {name}",
							},
						},
						title: "configure agent",
					},
				}}
				state="pending"
			/>
		);
		expect(container.textContent).toContain("Change the agent Notes");
		expect(container.textContent).not.toContain("configure agent");
		expect(
			buttons(container).map((button) => button.textContent?.trim())
		).toEqual(["Allow once", "Deny"]);
	});

	test("a record whose input was too large says so", () => {
		const container = render(
			<ApprovalRecordCard
				request={{
					options: OPTIONS,
					requestId: "perm-5",
					toolCall: { inputTruncated: true, kind: "edit", title: "Write" },
				}}
				state="allowed"
			/>
		);
		expect(container.textContent).toContain(
			"The full request was too large to keep here."
		);
	});
});
