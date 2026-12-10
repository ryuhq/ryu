import { describe, expect, test } from "bun:test";
import { soleLinkHref } from "./markdown-renderers.tsx";

type Node = NonNullable<Parameters<typeof soleLinkHref>[0]>;

const link = (href: string): Node["children"][number] => ({
	children: [{ type: "text", value: href }],
	properties: { href },
	tagName: "a",
	type: "element",
});
const text = (value: string): Node["children"][number] => ({
	type: "text",
	value,
});
const paragraph = (children: Node["children"]): Node => ({
	children,
	properties: {},
	tagName: "p",
	type: "element",
});

describe("soleLinkHref", () => {
	test("a paragraph that is only a link gives its href", () => {
		const href = "https://youtu.be/aqz-KE-bpKQ";
		expect(soleLinkHref(paragraph([link(href)]))).toBe(href);
		expect(soleLinkHref(paragraph([text(" "), link(href), text("\n")]))).toBe(
			href
		);
	});

	test("a link inside a sentence, two links, or no node give null", () => {
		const href = "https://youtu.be/aqz-KE-bpKQ";
		expect(soleLinkHref(paragraph([text("see "), link(href)]))).toBeNull();
		expect(soleLinkHref(paragraph([link(href), link(href)]))).toBeNull();
		expect(soleLinkHref(undefined)).toBeNull();
	});
});
