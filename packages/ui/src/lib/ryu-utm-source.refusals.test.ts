import { describe, expect, test } from "bun:test";
import {
	RYU_UTM_RULES,
	registerRyuServiceHosts,
	withRyuUtmSource,
} from "./ryu-utm-source.ts";

// The second half of the table test of `withRyuUtmSource`, with hosts that are
// Ryu's own, local or private, and addresses that look signed or carry a
// credential. Every entry of every list in the module is walked.

const TAG = "utm_source=ryuhq.com";
const tag = (url: string) => withRyuUtmSource(url, []);
/** The addresses of a list that the function changed: none when all hold. */
const changed = (urls: string[]) => urls.filter((url) => tag(url) !== url);

describe("own, local and private hosts are left alone", () => {
	const rows: [name: string, input: string][] = [
		["ryuhq.com", "https://ryuhq.com/pricing"],
		["a subdomain of ryuhq.com", "https://docs.ryuhq.com/docs"],
		["a deep subdomain of ryuhq.com", "https://a.b.app.ryuhq.com/x"],
		["ryuhq.com in upper case", "https://DOCS.RYUHQ.COM/docs"],
		["ryuhq.com with a trailing dot", "https://ryuhq.com./"],
		["amajor.ai", "https://amajor.ai/"],
		["a subdomain of amajor.ai", "https://data.amajor.ai/js/script.js"],
		["a managed site of Ryu", "https://docs.sites.ryu.app/"],
		["localhost", "http://localhost:7980/api"],
		["localhost with a dot", "http://localhost./"],
		["a single-label host", "http://ryu-pi/"],
		["IPv4", "http://192.168.1.20:7980/"],
		["IPv4 loopback", "http://127.0.0.1:3000/"],
		["public IPv4", "https://8.8.8.8/"],
		["IPv4 written as one number", "http://2130706433/"],
		["IPv4 written in hex", "http://0x7f.0.0.1/"],
		["IPv4 written short", "http://127.1/"],
		["IPv6", "http://[::1]:7980/"],
		["IPv6 global", "https://[2001:db8::1]/a"],
		["IPv6 with an embedded IPv4", "http://[::ffff:192.168.0.1]/"],
	];
	for (const [name, input] of rows) {
		test(name, () => {
			expect(tag(input)).toBe(input);
		});
	}

	for (const domain of RYU_UTM_RULES.ownDomains) {
		test(`own domain ${domain} and its subdomains`, () => {
			const urls = [`https://${domain}/a`, `https://www.${domain}/a?x=1#y`];
			expect(changed(urls)).toEqual([]);
		});
	}
	for (const suffix of RYU_UTM_RULES.privateSuffixes) {
		test(`private ending .${suffix}`, () => {
			const urls = [
				`https://node.${suffix}/a`,
				`https://a.node.${suffix}./a`,
				`https://NODE.${suffix.toUpperCase()}/a`,
			];
			expect(changed(urls)).toEqual([]);
		});
	}

	test("the hosts the brief names are on the lists", () => {
		for (const suffix of [
			"local",
			"internal",
			"lan",
			"test",
			"localhost",
			"onion",
		]) {
			expect(RYU_UTM_RULES.privateSuffixes).toContain(suffix);
		}
		expect(RYU_UTM_RULES.ownDomains).toContain("ryuhq.com");
		expect(RYU_UTM_RULES.ownDomains).toContain("amajor.ai");
	});

	test("a host that only looks like an own or private one is tagged", () => {
		for (const input of [
			"https://ryuhq.com.evil-site.org/",
			"https://notryuhq.com/",
			"https://ryuhq.community/",
			"https://amajor.ai.evil-site.org/",
			"https://localhost.evil-site.org/",
			"https://local.evil-site.org/",
			"https://mylan.net/",
			"https://ts.network/",
		]) {
			expect(tag(input)).toBe(`${input}?${TAG}`);
		}
	});
});

describe("the active node and Ryu's services", () => {
	test("a host the caller names is left alone, as host name or address", () => {
		const node = "https://node.acme-corp.com:7980/api/files/1";
		expect(tag(node)).toBe(`${node}?${TAG}`);
		expect(withRyuUtmSource(node, ["node.acme-corp.com"])).toBe(node);
		expect(withRyuUtmSource(node, ["https://NODE.acme-corp.com:7980"])).toBe(
			node
		);
		expect(withRyuUtmSource(node, new Set(["node.acme-corp.com:7980"]))).toBe(
			node
		);
		// Only that host: a sibling and the parent are outside sites.
		expect(
			withRyuUtmSource("https://www.acme-corp.com/", ["node.acme-corp.com"])
		).toBe(`https://www.acme-corp.com/?${TAG}`);
		expect(
			withRyuUtmSource("https://example.com/", ["", "not a host", "://"])
		).toBe(`https://example.com/?${TAG}`);
	});

	test("hosts the app registered are the default and are only ever added", () => {
		const first = "https://ryu-node-one.acme-corp.com/x";
		const second = "https://ryu-node-two.acme-corp.com/x";
		expect(withRyuUtmSource(first)).toBe(`${first}?${TAG}`);
		registerRyuServiceHosts(
			"https://ryu-node-one.acme-corp.com:7980",
			"",
			"://"
		);
		expect(withRyuUtmSource(first)).toBe(first);
		expect(withRyuUtmSource(second)).toBe(`${second}?${TAG}`);
		registerRyuServiceHosts("ryu-node-two.acme-corp.com");
		expect(withRyuUtmSource(first)).toBe(first);
		expect(withRyuUtmSource(second)).toBe(second);
		// An explicit list replaces the registered one: the function is pure.
		expect(withRyuUtmSource(first, [])).toBe(`${first}?${TAG}`);
	});

	test("one trailing dot on a named host or on the link is the same host", () => {
		const plain = "https://node.dot-corp.com/x";
		const dotted = "https://node.dot-corp.com./x";
		expect(tag(plain)).toBe(`${plain}?${TAG}`);
		expect(tag(dotted)).toBe(`${dotted}?${TAG}`);
		for (const named of [
			"node.dot-corp.com",
			"node.dot-corp.com.",
			"https://node.dot-corp.com./",
			"https://NODE.dot-corp.com.:7980/api",
		]) {
			expect(withRyuUtmSource(plain, [named])).toBe(plain);
			expect(withRyuUtmSource(dotted, [named])).toBe(dotted);
		}
		// Registered with the dot, opened without it, and the other way round.
		const first = "https://ryu-node-three.dot-corp.com/x";
		const second = "https://ryu-node-four.dot-corp.com./x";
		expect(withRyuUtmSource(first)).toBe(`${first}?${TAG}`);
		expect(withRyuUtmSource(second)).toBe(`${second}?${TAG}`);
		registerRyuServiceHosts(
			"https://ryu-node-three.dot-corp.com./",
			"ryu-node-four.dot-corp.com"
		);
		expect(withRyuUtmSource(first)).toBe(first);
		expect(withRyuUtmSource(second)).toBe(second);
		// Still only that host.
		expect(
			withRyuUtmSource("https://dot-corp.com./", ["node.dot-corp.com."])
		).toBe(`https://dot-corp.com./?${TAG}`);
	});

	test("naming a host never throws, whatever it is given", () => {
		const other = "https://example.com/a";
		for (const value of [undefined, null, 5, {}, []]) {
			// SAFETY: the runtime guard is what is under test.
			const unsafe = value as unknown as string;
			expect(() => registerRyuServiceHosts(unsafe)).not.toThrow();
			expect(withRyuUtmSource(other, [unsafe])).toBe(`${other}?${TAG}`);
		}
	});
});

describe("a signed or credential-carrying address is left alone", () => {
	// The names the brief lists, as they are written in real addresses.
	const named = [
		"X-Amz-Signature",
		"X-Amz-Credential",
		"X-Amz-Security-Token",
		"X-Goog-Signature",
		"GoogleAccessId",
		"Signature",
		"sig",
		"signature",
		"hmac",
		"token",
		"access_token",
		"id_token",
		"refresh_token",
		"code",
		"state",
		"key",
		"api_key",
		"apikey",
		"secret",
		"password",
		"auth",
		"session",
		"sid",
		"jwt",
		"ticket",
		"otp",
		"magic",
		"Policy",
		"Key-Pair-Id",
	];
	for (const name of named) {
		test(`parameter ${name}`, () => {
			const urls = [
				`https://files.example.org/a?${name}=abc123`,
				`https://files.example.org/a?x=1&${name}=abc123#frag`,
				`https://files.example.org/a?${name.toUpperCase()}=abc123`,
				`https://files.example.org/a?${name.toLowerCase()}`,
			];
			expect(changed(urls)).toEqual([]);
		});
	}

	for (const name of RYU_UTM_RULES.refusedNames) {
		test(`listed name ${name}`, () => {
			const urls = [
				`https://files.example.org/a?${name}=1`,
				`https://files.example.org/a?v=2;${name.toUpperCase()}=1`,
				`https://files.example.org/a?${encodeURIComponent(name)}=1`,
				`https://files.example.org/#${name}=1`,
			];
			expect(changed(urls)).toEqual([]);
		});
	}
	for (const prefix of RYU_UTM_RULES.refusedNamePrefixes) {
		test(`any name that starts with ${prefix}`, () => {
			const urls = [
				`https://files.example.org/a?${prefix}anything=1`,
				`https://files.example.org/a?${prefix.toUpperCase()}Date=1`,
			];
			expect(changed(urls)).toEqual([]);
		});
	}
	for (const part of RYU_UTM_RULES.refusedNameParts) {
		test(`any name that contains ${part}`, () => {
			const urls = [
				`https://files.example.org/a?my${part}2=1`,
				`https://files.example.org/a?MY_${part.toUpperCase()}=1`,
			];
			expect(changed(urls)).toEqual([]);
		});
	}
	test("the parts the brief names are on the list", () => {
		for (const part of ["token", "signature", "secret", "auth"]) {
			expect(RYU_UTM_RULES.refusedNameParts).toContain(part);
		}
	});

	const rows: [name: string, input: string][] = [
		[
			"an S3 presigned address",
			"https://bucket.s3.amazonaws.com/file.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIA%2F20261126&X-Amz-Date=20261126T000000Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Signature=0f0f",
		],
		[
			"a Google Cloud signed address",
			"https://storage.googleapis.com/b/o?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=a%40b&X-Goog-Signature=ab12",
		],
		[
			"a CloudFront signed address (Expires with Signature)",
			"https://d111.cloudfront.net/v.mp4?Expires=1764000000&Signature=abc&Key-Pair-Id=K2",
		],
		[
			"an Azure SAS address (sv with sig)",
			"https://acct.blob.core.windows.net/c/b?sv=2024-01-01&se=2026-12-01&sr=b&sp=r&sig=abc%3D",
		],
		[
			"an OAuth return address",
			"https://app.example.org/done?code=4%2FP7q&state=xyz",
		],
		["a name written with escapes", "https://example.org/?%74oken=abc"],
		["a name with a plus", "https://example.org/?+token=abc"],
		[
			"a credential in a nested address",
			"https://example.org/go?next=https://other.org/?token=abc",
		],
		["a token in the fragment", "https://app.example.org/#access_token=abc"],
		[
			"a token in a fragment route",
			"https://app.example.org/#/page?id_token=abc",
		],
	];
	for (const [name, input] of rows) {
		test(name, () => {
			expect(tag(input)).toBe(input);
		});
	}

	// Forms the second reader's probes found tagged, as real addresses write
	// them. Each name is also on the one list, which the loop above walks.
	const found: [name: string, input: string][] = [
		["Akamai long token", "https://cdn.example.org/v.m3u8?hdntl=exp=1~hmac=ab"],
		["CDN77", "https://x.rsc.cdn77.org/v.mp4?secure=abc,1700000000"],
		["Upyun", "https://x.b0.upaiyun.com/f.jpg?_upt=abcd12341700000000"],
		[
			"Facebook CDN",
			"https://scontent.xx.fbcdn.net/v/t1/x.jpg?_nc_cat=1&ccb=1-7&oh=00_AfX&oe=65A",
		],
		[
			"Instagram CDN",
			"https://scontent.cdninstagram.com/v/x.jpg?stp=dst-jpg&oh=00_A&oe=65",
		],
		[
			"Google video, second signature",
			"https://r1.googlevideo.com/videoplayback?expire=1&sparams=expire&lsig=AG3",
		],
		["sgn", "https://e.example.org/f?expires=1&sgn=abc"],
		["mac", "https://e.example.org/f?mac=abcdef&ts=1"],
		["digest", "https://e.example.org/f?digest=abcdef"],
		["checksum", "https://e.example.org/f?checksum=abcdef"],
		["access_key", "https://api.example.org/data?access_key=SECRET"],
		["accessKey", "https://api.example.org/data?accessKey=SECRET"],
		["app_key", "https://api.example.org/data?app_key=SECRET&app_id=1"],
		["private_key", "https://api.example.org/data?private_key=SECRET"],
		[
			"appid as an API key",
			"https://api.openweathermap.org/data/2.5/weather?q=London&appid=SECRET",
		],
		["otp_code", "https://e.example.org/2fa?otp_code=123456"],
		["verification_code", "https://app.example.org/v?verification_code=123"],
		[
			"confirmation_code",
			"https://app.example.org/account/activate?confirmation_code=123",
		],
		["login_code", "https://app.example.org/enter?login_code=123456"],
		["user_code", "https://www.google.com/device?user_code=ABCD"],
		["a device code", "https://microsoft.com/devicelogin?otc=ABCD1234"],
		["passcode", "https://meet.example.org/r/1?passcode=1234"],
		["pin", "https://meet.example.org/r/1?pin=1234"],
		["invite", "https://app.example.org/join?invite=abc"],
		["csrf", "https://e.example.org/f?csrf=abcdef"],
		[
			"a WordPress action link",
			"https://e.example.org/wp-admin/post.php?action=trash&post=1&_wpnonce=abc",
		],
		[
			"an OAuth request on a path of its own",
			"https://id.example.org/connect/authorization?client_id=c&redirect_uri=https://e.example.org/cb&response_type=code",
		],
		[
			"an OAuth request with PKCE and no return address",
			"https://id.example.org/as/authorization.oauth2?client_id=c&response_type=code&code_challenge=x",
		],
		["nginx secure link", "https://dl.example.org/f.zip?st=abc&e=1700000000"],
	];
	for (const [name, input] of found) {
		test(`found by the probes: ${name}`, () => {
			expect(tag(input)).toBe(input);
		});
	}

	for (const [first, second] of RYU_UTM_RULES.refusedNamePairs) {
		test(`${first} together with ${second}, on any path`, () => {
			const urls = [
				`https://id.example.org/x?${first}=a&${second}=b`,
				`https://id.example.org/a/b?v=1&${second}=b&w=2&${first.toUpperCase()}=a#f`,
				`https://id.example.org/?${encodeURIComponent(first)}=a;${second}=b`,
			];
			expect(changed(urls)).toEqual([]);
			// Alone, each of the two is an ordinary parameter.
			for (const name of [first, second]) {
				const alone = `https://id.example.org/x?${name}=a`;
				expect(tag(alone)).toBe(`${alone}&${TAG}`);
			}
		});
	}
	test("the names and the pair the review decided are on the lists", () => {
		for (const name of [
			"hdntl",
			"secure",
			"_upt",
			"oh",
			"access_key",
			"app_key",
			"otp_code",
			"verification_code",
			"user_code",
			"passcode",
			"invite",
		]) {
			expect(RYU_UTM_RULES.refusedNames).toContain(name);
		}
		expect(RYU_UTM_RULES.refusedNamePairs).toContainEqual([
			"client_id",
			"redirect_uri",
		]);
	});

	for (const step of RYU_UTM_RULES.refusedPathSteps) {
		test(`a path step ${step}`, () => {
			const urls = [
				`https://accounts.example.org/${step}`,
				`https://accounts.example.org/v2/${step}/abc123?x=1`,
				`https://accounts.example.org/${step.toUpperCase()}/`,
			];
			expect(changed(urls)).toEqual([]);
		});
	}
	test("a path that only contains such a word is tagged", () => {
		for (const input of [
			"https://example.org/blog/login-tips",
			"https://example.org/authors/ada",
			"https://example.org/verify-your-facts",
		]) {
			expect(tag(input)).toBe(`${input}?${TAG}`);
		}
	});

	// Path forms the second reader's probes found tagged.
	const steps: [name: string, input: string][] = [
		[
			"a sign-in step written with a percent code",
			"https://example.com/%6Cogin?next=/",
		],
		[
			"a sign-in step with a matrix parameter",
			"https://example.com/login;jsessionid=ABC123",
		],
		[
			"a session in a matrix parameter",
			"https://example.com/app/home;jsessionid=ABC123",
		],
		[
			"a session in a matrix parameter, upper case",
			"https://example.com/app;JSESSIONID=A/home",
		],
		[
			"a token inside a path step",
			"https://x.b-cdn.net/bcdn_token=abc&expires=1/v.mp4",
		],
		["a path step that does not decode", "https://example.com/%zz/a"],
	];
	for (const [name, input] of steps) {
		test(`in the path: ${name}`, () => {
			expect(tag(input)).toBe(input);
		});
	}
	test("a path step with an ordinary parameter or escape is tagged", () => {
		for (const input of [
			"https://example.com/list;page=2/items",
			"https://example.com/a=1&b=2/c",
			"https://example.com/caf%C3%A9/menu",
			"https://example.com/@user/post",
		]) {
			expect(tag(input)).toBe(`${input}?${TAG}`);
		}
	});
});

describe("a value that looks like a signature leaves the address alone", () => {
	const HEX = "0123456789abcdef0123456789ABCDEF";
	// Twelve characters of the base64url alphabet that are no hex word.
	const URL_SAFE = "GhIjKlMn-_Yz".repeat(4);
	const at = (value: string) =>
		`https://files.example.org/a.jpg?w=400&v=${value}`;

	test("the fixtures have the lengths the rule names", () => {
		expect(HEX).toHaveLength(32);
		expect(URL_SAFE.slice(0, 40)).toHaveLength(40);
	});

	const tagged: [name: string, input: string][] = [
		["31 hex characters", at(HEX.slice(0, 31))],
		["39 characters of base64url", at(URL_SAFE.slice(0, 39))],
		[
			"37 characters of base64 and two of padding",
			at(`${URL_SAFE.slice(0, 37)}==`),
		],
		["a UUID", at("123e4567-e89b-12d3-a456-426614174000")],
		["32 hex characters and another character", at(`${HEX}.jpg`)],
		[
			"40 characters with a dot among them",
			at(`${URL_SAFE.slice(0, 20)}.${URL_SAFE.slice(0, 20)}`),
		],
		[
			"40 characters with an escaped space",
			at(`${URL_SAFE.slice(0, 20)}%20${URL_SAFE.slice(0, 20)}`),
		],
		[
			"a long value in the path, not in the query",
			`https://files.example.org/${HEX}${HEX}/a.jpg`,
		],
		["a long anchor", `https://files.example.org/a#${URL_SAFE}`],
		["a short s, as a search", "https://blog.example.org/?s=utm+links"],
	];
	for (const [name, input] of tagged) {
		test(`tagged: ${name}`, () => {
			const joined = input.includes("#")
				? input.replace("#", `?${TAG}#`)
				: `${input}${input.includes("?") ? "&" : "?"}${TAG}`;
			expect(tag(input)).toBe(joined);
		});
	}

	const left: [name: string, input: string][] = [
		["32 hex characters", at(HEX)],
		["32 hex characters in upper case", at(HEX.toUpperCase())],
		["64 hex characters", at(`${HEX}${HEX}`)],
		["40 characters of base64url", at(URL_SAFE.slice(0, 40))],
		["48 characters of base64url", at(URL_SAFE)],
		[
			"40 characters of base64 with + and /",
			at(`${URL_SAFE.slice(0, 36)}+/+/`),
		],
		[
			"38 characters of base64 and two of padding",
			at(`${URL_SAFE.slice(0, 38)}==`),
		],
		["escaped padding", at(`${URL_SAFE.slice(0, 38)}%3D%3D`)],
		["escaped + and /", at(`${URL_SAFE.slice(0, 36)}%2B%2F%2b%2f`)],
		[
			"the value of the first parameter",
			`https://files.example.org/a?v=${HEX}&w=400`,
		],
		["a value after a ;", `https://files.example.org/a?w=400;v=${HEX}`],
		["a value before a fragment", `${at(HEX)}#top`],
		[
			"a value with no name, beside a named one",
			`https://files.example.org/a?w=400&${HEX}`,
		],
		[
			"a value with no name, first",
			`https://files.example.org/a?${URL_SAFE}&w=400`,
		],
		[
			"imgix, signed",
			"https://x.imgix.net/a.jpg?w=400&s=0123456789abcdef0123456789abcdef",
		],
		[
			"imgix, signed, nothing else",
			"https://x.imgix.net/a.jpg?s=0123456789abcdef0123456789abcdef",
		],
	];
	for (const [name, input] of left) {
		test(`left alone: ${name}`, () => {
			expect(tag(input)).toBe(input);
		});
	}
});
