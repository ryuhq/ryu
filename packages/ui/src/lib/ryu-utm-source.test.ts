import { describe, expect, test } from "bun:test";
import {
	RYU_UTM_PARAMETER,
	RYU_UTM_SOURCE,
	withRyuUtmSource,
} from "./ryu-utm-source.ts";

const TAG = "utm_source=ryuhq.com";
/** No service host named: the pure function of one address. */
const tag = (url: string) => withRyuUtmSource(url, []);

describe("the tag", () => {
	test("is utm_source=ryuhq.com, from one constant", () => {
		expect(RYU_UTM_PARAMETER).toBe("utm_source");
		expect(RYU_UTM_SOURCE).toBe("ryuhq.com");
		expect(tag("https://example.com/a")).toBe(`https://example.com/a?${TAG}`);
	});
});

const TAGGED: [name: string, input: string, output: string][] = [
	[
		"plain address",
		"https://example.com/page",
		`https://example.com/page?${TAG}`,
	],
	["no path", "https://example.com", `https://example.com?${TAG}`],
	["root path", "https://example.com/", `https://example.com/?${TAG}`],
	["http", "http://example.com/a", `http://example.com/a?${TAG}`],
	[
		"with a query",
		"https://example.com/s?q=tea",
		`https://example.com/s?q=tea&${TAG}`,
	],
	[
		"with a fragment",
		"https://example.com/doc#part-2",
		`https://example.com/doc?${TAG}#part-2`,
	],
	[
		"with query and fragment",
		"https://example.com/doc?v=3#part-2",
		`https://example.com/doc?v=3&${TAG}#part-2`,
	],
	["ending in ?", "https://example.com/doc?", `https://example.com/doc?${TAG}`],
	[
		"ending in &",
		"https://example.com/doc?a=1&",
		`https://example.com/doc?a=1&${TAG}`,
	],
	[
		"ending in ? before a fragment",
		"https://example.com/doc?#top",
		`https://example.com/doc?${TAG}#top`,
	],
	[
		"ending in & before a fragment",
		"https://example.com/doc?a=1&#top",
		`https://example.com/doc?a=1&${TAG}#top`,
	],
	[
		"empty fragment",
		"https://example.com/doc#",
		`https://example.com/doc?${TAG}#`,
	],
	[
		"a second ? stays in the query",
		"https://example.com/doc?a=1?b=2",
		`https://example.com/doc?a=1?b=2&${TAG}`,
	],
	[
		"a ? inside the fragment is not a query",
		"https://example.com/doc#section?x=1",
		`https://example.com/doc?${TAG}#section?x=1`,
	],
	[
		"other utm parameters do not stop the tag",
		"https://example.com/?utm_medium=chat&utm_campaign=spring",
		`https://example.com/?utm_medium=chat&utm_campaign=spring&${TAG}`,
	],
	[
		"percent-encoded query kept byte for byte",
		"https://example.com/s?q=caf%C3%A9%20au+lait&x=%2f%2F",
		`https://example.com/s?q=caf%C3%A9%20au+lait&x=%2f%2F&${TAG}`,
	],
	[
		"non-ASCII query and path kept byte for byte",
		"https://example.com/日本/検索?q=東京&x=é",
		`https://example.com/日本/検索?q=東京&x=é&${TAG}`,
	],
	[
		"an internationalised host keeps its letters",
		"https://bücher.example.org/titel",
		`https://bücher.example.org/titel?${TAG}`,
	],
	[
		"a punycode host",
		"https://xn--bcher-kva.example.org/",
		`https://xn--bcher-kva.example.org/?${TAG}`,
	],
	[
		"upper case scheme and host",
		"HTTPS://Example.COM/A",
		`HTTPS://Example.COM/A?${TAG}`,
	],
	["a port", "https://example.com:8443/a", `https://example.com:8443/a?${TAG}`],
	[
		"a trailing dot on the host",
		"https://example.com./a",
		`https://example.com./a?${TAG}`,
	],
	[
		"an @ in the path is no user name",
		"https://example.com/@ada",
		`https://example.com/@ada?${TAG}`,
	],
	[
		"a plain anchor that names a topic",
		"https://example.com/api#authentication",
		`https://example.com/api?${TAG}#authentication`,
	],
	[
		"Expires without a signature",
		"https://example.com/f?Expires=1764000000",
		`https://example.com/f?Expires=1764000000&${TAG}`,
	],
	[
		"sv without sig",
		"https://example.com/f?sv=2024-01-01",
		`https://example.com/f?sv=2024-01-01&${TAG}`,
	],
];

describe("where the tag goes", () => {
	for (const [name, input, output] of TAGGED) {
		test(name, () => {
			expect(tag(input)).toBe(output);
		});
	}

	test("twice equals once, for every row", () => {
		for (const [, input, output] of TAGGED) {
			expect(tag(output)).toBe(output);
			expect(tag(tag(input))).toBe(tag(input));
		}
	});

	test("only the tag is new: taking its text out gives the input back", () => {
		for (const [, input, output] of TAGGED) {
			const at = output.indexOf(TAG);
			const left = output.slice(0, at);
			const right = output.slice(at + TAG.length);
			// The one character before the tag is the `?` or `&` that joins it,
			// unless the input ended its query with one already.
			const candidates = [left + right, left.slice(0, -1) + right];
			expect(candidates).toContain(input);
		}
	});

	test("reads back with the tag once and every other part unchanged", () => {
		for (const [, input] of TAGGED) {
			const before = new URL(input);
			const after = new URL(tag(input));
			expect(after.searchParams.getAll("utm_source")).toEqual(["ryuhq.com"]);
			expect(after.host).toBe(before.host);
			expect(after.pathname).toBe(before.pathname);
			expect(after.hash).toBe(before.hash);
			after.searchParams.delete("utm_source");
			expect([...after.searchParams.entries()]).toEqual([
				...before.searchParams.entries(),
			]);
		}
	});
});

describe("an address that already names utm_source is left alone", () => {
	for (const input of [
		"https://example.com/?utm_source=newsletter",
		"https://example.com/?a=1&UTM_SOURCE=x",
		"https://example.com/?Utm_Source=x#frag",
		"https://example.com/?utm%5Fsource=x",
		"https://example.com/?%55TM_SOURCE=x",
		"https://example.com/?a=1;utm_source=x",
		"https://example.com/?utm_source",
		"https://example.com/?utm_source=",
		`https://example.com/?${TAG}`,
		`https://example.com/?${TAG}#frag`,
		// The array and map spellings that PHP and Rails read as `utm_source`.
		"https://example.com/?utm_source[]=x",
		"https://example.com/?a=1&UTM_SOURCE[0]=x",
		"https://example.com/?utm_source%5B%5D=x",
		"https://example.com/?utm_source%5bkey%5d=x",
		"https://example.com/?utm_source%00=x",
		"https://example.com/?utm_source.x=1",
	]) {
		test(input, () => {
			expect(tag(input)).toBe(input);
		});
	}

	test("a name that only starts with utm_source is another parameter", () => {
		for (const input of [
			"https://example.com/?utm_source_platform=x",
			"https://example.com/?utm_source-old=x",
			"https://example.com/?utm_sources=x",
		]) {
			expect(tag(input)).toBe(`${input}&${TAG}`);
		}
	});
});

describe("an address whose parts can be read in two ways is left alone", () => {
	const rows: [name: string, input: string][] = [
		["four slashes and an empty user part", "http:////@example.com/"],
		["three slashes", "http:///example.com/x"],
		["three slashes, https", "https:///example.com/x?a=1"],
		["many slashes", "https://///example.com/"],
		["an own host that ends in two dots", "https://ryuhq.com../x"],
		["an outside host that ends in two dots", "https://example.com../x"],
		["an empty label inside the host", "https://example..com/x"],
		["a query that is one bare value", "https://example.com/?12345"],
		["a bare value before a fragment", "https://example.com/?abcdef01#Key58"],
		["a bare value that ends in &", "https://example.com/?12345&"],
		["a bare value with an @", "https://example.com?@evil.example/"],
		["a bare word", "https://example.com/page?print"],
	];
	for (const [name, input] of rows) {
		test(name, () => {
			expect(tag(input)).toBe(input);
		});
	}

	test("a flag beside a named value, and two flags, are still tagged", () => {
		for (const input of [
			"https://example.com/?print&page=2",
			"https://example.com/?page=2&print",
			"https://example.com/?print&mobile",
			"https://example.com/?a=1&&b=2",
		]) {
			expect(tag(input)).toBe(`${input}&${TAG}`);
		}
		expect(tag("https://example.com/?a=1&&")).toBe(
			`https://example.com/?a=1&&${TAG}`
		);
	});
});

describe("what is no outside web address is left alone", () => {
	const rows: [name: string, input: string][] = [
		["mailto", "mailto:ada@example.com?subject=hi"],
		["tel", "tel:+6512345678"],
		["sms", "sms:+6512345678"],
		["data", "data:text/html,<p>x</p>"],
		["blob", "blob:https://example.com/0b0f6c1e"],
		["file", "file:///C:/Users/ada/notes.txt"],
		["ftp", "ftp://example.com/file"],
		["javascript", "javascript:alert(1)"],
		["websocket", "wss://example.com/socket"],
		["app scheme", "ryu://nodes/connect?url=x"],
		["custom scheme", "obsidian://open?vault=a"],
		["tauri", "tauri://localhost/index.html"],
		["extension", "chrome-extension://abcdefghijklmnopabcdefghijklmnop/a"],
		["internal citation anchor", "#ryu-cite-1"],
		["internal mention anchor", "#ryu-mention-agent-x"],
		["internal file anchor", "#ryu-file-0"],
		["plain anchor", "#top"],
		["relative path", "/docs/page"],
		["relative file", "docs/page.html"],
		["dot relative", "./page?x=1"],
		["protocol relative", "//example.com/page"],
		["query only", "?x=1"],
		["empty string", ""],
		["blank", "   "],
		["text that is no address", "see example.com for more"],
		["a bare host", "example.com/page"],
		["a word", "hello"],
		["scheme without slashes", "https:example.com/page"],
		["scheme with one slash", "https:/example.com/page"],
		["no host", "https://"],
		["no host with a path", "https:///page"],
		["no host with a query", "https://?x=1"],
		["leading space", " https://example.com/"],
		["trailing space", "https://example.com/ "],
		["space inside", "https://example.com/a b"],
		["tab inside", "https://exa\tmple.com/"],
		["line break inside", "https://example.com/\npath"],
		["backslash", "https://example.com\\@evil.example/"],
		["control character", "https://example.com/\u0000"],
		["malformed escape in a name", "https://example.com/?%zz=1"],
	];
	for (const [name, input] of rows) {
		test(name, () => {
			expect(tag(input)).toBe(input);
		});
	}

	test("a very long address: the limit of 2,000 holds for the result", () => {
		// `?` and the tag are 21 characters, so 1,979 is the longest that fits.
		const fits = `https://example.com/${"a".repeat(1979 - 20)}`;
		expect(fits).toHaveLength(1979);
		expect(tag(fits)).toBe(`${fits}?${TAG}`);
		expect(tag(fits)).toHaveLength(2000);
		const oneMore = `${fits}a`;
		expect(tag(oneMore)).toBe(oneMore);
		// A query that ends in `&` needs the 20 characters of the tag only.
		const withQuery = `https://example.com/${"a".repeat(1980 - 25)}?b=1&`;
		expect(withQuery).toHaveLength(1980);
		expect(tag(withQuery)).toHaveLength(2000);
		expect(tag(`${withQuery}c=2`)).toBe(`${withQuery}c=2`);
		const atLimit = `https://example.com/${"a".repeat(2000 - 20)}`;
		expect(atLimit).toHaveLength(2000);
		expect(tag(atLimit)).toBe(atLimit);
		const huge = `https://example.com/${"a".repeat(100_000)}`;
		expect(tag(huge)).toBe(huge);
	});

	test("never throws, whatever it is given", () => {
		for (const value of [undefined, null, 7, {}, [], Symbol("x")]) {
			// SAFETY: the runtime guard is what is under test.
			const unsafe = value as unknown as string;
			expect(withRyuUtmSource(unsafe)).toBe(unsafe);
		}
		// A list of hosts that is no list: the address comes back as it was. An
		// entry that is no text names no host.
		const input = "https://example.com/";
		for (const [hosts, output] of [
			[null, input],
			[5, input],
			[[5], `${input}?${TAG}`],
			[[null], `${input}?${TAG}`],
		] as const) {
			// SAFETY: the runtime guard is what is under test.
			const unsafe = hosts as unknown as string[];
			expect(withRyuUtmSource(input, unsafe)).toBe(output);
		}
	});
});

describe("an address with a user name or password is left alone", () => {
	for (const input of [
		"https://ada@example.com/",
		"https://ada:secret@example.com/",
		"https://:secret@example.com/",
		"https://@example.com/",
		"https://example.com@evil.example/",
		"https://example.com%40evil.example@host.example/",
	]) {
		test(input, () => {
			expect(tag(input)).toBe(input);
		});
	}
});
