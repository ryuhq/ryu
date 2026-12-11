import { afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { moveIntoPreservingState } from "./reparent.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

type MoveTarget = HTMLDivElement & {
	moveBefore?: (node: Node, child: Node | null) => void;
};

function mount() {
	const from = document.createElement("div");
	const to = document.createElement("div") as MoveTarget;
	const item = document.createElement("div");
	from.append(item);
	document.body.append(from, to);
	return { from, item, to };
}

afterEach(() => {
	document.body.replaceChildren();
});

describe("moveIntoPreservingState", () => {
	test("uses the atomic move when the engine has it and reports state kept", () => {
		const { item, to } = mount();
		const calls: [Node, Node | null][] = [];
		to.moveBefore = (node, child) => {
			calls.push([node, child]);
			to.append(node);
		};
		expect(moveIntoPreservingState(to, item)).toBe(true);
		expect(calls).toEqual([[item, null]]);
		expect(item.parentElement).toBe(to);
	});

	test("falls back to append and reports a reload when there is no atomic move", () => {
		const { item, to } = mount();
		// Shadow any engine implementation, as on WebKit today.
		to.moveBefore = undefined;
		expect(moveIntoPreservingState(to, item)).toBe(false);
		expect(item.parentElement).toBe(to);
	});

	test("falls back to append when the engine refuses the atomic move", () => {
		const { item, to } = mount();
		to.moveBefore = () => {
			throw new DOMException("refused", "HierarchyRequestError");
		};
		expect(moveIntoPreservingState(to, item)).toBe(false);
		expect(item.parentElement).toBe(to);
	});

	test("first placement of a detached item never tries the atomic move", () => {
		const to = document.createElement("div") as MoveTarget;
		document.body.append(to);
		const item = document.createElement("div");
		let used = false;
		to.moveBefore = () => {
			used = true;
		};
		expect(moveIntoPreservingState(to, item)).toBe(false);
		expect(used).toBe(false);
		expect(item.parentElement).toBe(to);
	});
});
