// Ryu's source tag on external links of agent messages.
//
// When a chat offers an address from an agent's reply or tool result to open in
// the person's browser, the address gets `utm_source=ryuhq.com`, so the site
// that is visited can tell the visit came from Ryu. Every surface calls
// `withRyuUtmSource`; none builds the tag by itself. The stored message, the
// visible link text, what is copied and every request the app or the node
// makes itself keep the agent's own address.
//
// The function answers with its input, unchanged, whenever a rule below does
// not hold, and it never throws. The rule of thumb is: when unsure, do not tag.

/** The value of the tag. One place; a brand setting would replace this. */
export const RYU_UTM_SOURCE = "ryuhq.com";
/** The name of the tag. */
export const RYU_UTM_PARAMETER = "utm_source";

const TAG = `${RYU_UTM_PARAMETER}=${RYU_UTM_SOURCE}`;

/** Longer addresses are left alone: some servers and proxies cut them. The
 *  limit holds for the address that opens, so for the result with its tag. */
const MAX_ADDRESS_LENGTH = 2000;

/** Ryu's and its maker's own sites and services, with every subdomain. The
 *  repo has no shared list of own hosts; this is the one for links. */
const OWN_DOMAINS = ["ryuhq.com", "amajor.ai", "amajorai.com", "ryu.app"];

/** Endings of names that never leave a private network or a test bench, and
 *  the hidden-service ending. `ts.net` is the mesh name of a tailnet device,
 *  which is how a remote node is often reached. */
const PRIVATE_SUFFIXES = [
	"local",
	"localhost",
	"localdomain",
	"internal",
	"intranet",
	"private",
	"lan",
	"home",
	"corp",
	"test",
	"example",
	"invalid",
	"onion",
	"arpa",
	"ts.net",
];

// Parameter names that mark a signed address or one that carries a credential.
// A signed address stops working when a parameter is added, and a sign-in link
// must reach its site exactly as it was issued. Names are compared decoded and
// without case, in the query and in the fragment. This is the one list.
const REFUSED_NAMES = new Set([
	// Signed storage and CDN addresses (S3, Google Cloud, CloudFront, Azure SAS,
	// Akamai `hdnea`/`hdnts`, Cloudflare `verify`, Discord `hm`, and the plain
	// `sign`, `hash` and `md5` of many smaller signing schemes).
	"googleaccessid",
	"awsaccesskeyid",
	"signature",
	"sig",
	"sign",
	"hmac",
	"hm",
	"hash",
	"md5",
	"policy",
	"key-pair-id",
	"hdnea",
	"hdnts",
	"verify",
	// Akamai's long token, CDN77, Upyun, the Facebook and Instagram CDN, a
	// second signature of Google's video hosts, and plain names of small schemes.
	"hdntl",
	"secure",
	"_upt",
	"oh",
	"lsig",
	"sgn",
	"mac",
	"digest",
	"checksum",
	// Sign-in, single sign-on and one-time links.
	"token",
	"access_token",
	"id_token",
	"refresh_token",
	"code",
	"state",
	"nonce",
	"assertion",
	"samlrequest",
	"samlresponse",
	"jwt",
	"ticket",
	"otp",
	"oobcode",
	"magic",
	// One-time codes, device codes, invitations and anti-forgery values.
	"otp_code",
	"verification_code",
	"confirmation_code",
	"login_code",
	"user_code",
	"otc",
	"passcode",
	"pin",
	"invite",
	"code_challenge",
	"csrf",
	"_wpnonce",
	// Keys, secrets and sessions.
	"key",
	"api_key",
	"apikey",
	"secret",
	"password",
	"passwd",
	"pwd",
	"auth",
	"session",
	"sid",
	"sessid",
	"phpsessid",
	"jsessionid",
	"access_key",
	"accesskey",
	"app_key",
	"private_key",
	"appid",
	// Share keys of file hosts (Dropbox, Google Drive).
	"rlkey",
	"resourcekey",
]);
/** Any name that starts with one of these: the whole signing set of a cloud. */
const REFUSED_NAME_PREFIXES = ["x-amz-", "x-goog-"];
/** Any name that contains one of these. */
const REFUSED_NAME_PARTS = [
	"token",
	"signature",
	"secret",
	"auth",
	"password",
	"credential",
	"session",
	"apikey",
	"api_key",
	"api-key",
];
// `Expires` with `Signature` and the Azure SAS set (`sv` with `sig`) need no
// entry of their own: `signature` and `sig` refuse them already.

/** Two names that are harmless alone and mark a sign-in request or a signed
 *  address together, on any path: an OAuth request that sits on a path no step
 *  below names, and the common form of nginx's secure link. */
const REFUSED_NAME_PAIRS: [string, string][] = [
	["client_id", "redirect_uri"],
	["client_id", "response_type"],
	["st", "e"],
];

// A signature that no list can name shows in its value. An address is left
// alone when any value of its query is 32 or more hex characters (an MD5 or a
// longer digest, as in the signed form of imgix, `s=<32 hex>`), or 40 or more
// characters of the base64 or base64url alphabet and nothing else. A long
// value of one word is then left alone too, which is the safe side.
const HEX_VALUE = /^[0-9a-f]{32,}$/i;
const BASE64_VALUE = /^[A-Za-z0-9+/_-]+={0,2}$/;
const MIN_BASE64_VALUE_LENGTH = 40;

/** Path steps of sign-in, sign-out and one-time pages, whose secret often
 *  sits in the path where no parameter name can show it. */
const REFUSED_PATH_STEPS = new Set([
	"oauth",
	"oauth2",
	"authorize",
	"auth",
	"login",
	"signin",
	"sign-in",
	"logout",
	"signout",
	"sign-out",
	"sso",
	"saml",
	"callback",
	"reset-password",
	"password-reset",
	"verify",
	"confirm",
	"magic-link",
	"invite",
	"unsubscribe",
]);

/** The lists above, read only, so the tests can walk every entry. */
export const RYU_UTM_RULES = {
	ownDomains: OWN_DOMAINS,
	privateSuffixes: PRIVATE_SUFFIXES,
	refusedNamePairs: REFUSED_NAME_PAIRS,
	refusedNameParts: REFUSED_NAME_PARTS,
	refusedNamePrefixes: REFUSED_NAME_PREFIXES,
	refusedNames: [...REFUSED_NAMES],
	refusedPathSteps: [...REFUSED_PATH_STEPS],
} as const;

// Two slashes and no third: with more, readers disagree on where the host
// starts (`http:////@example.com/` has an empty user part for the parser).
const HTTP_START = /^https?:\/\/(?!\/)/i;
const IPV4 = /^\d+(?:\.\d+){3}$/;
// Space, control characters and the backslash: the parser drops or rewrites
// them, so the text and what the browser opens would differ.
const UNSAFE_CHARACTER = /[\s\\]|\p{Cc}/u;
/** Where the host part of an address ends. */
const AUTHORITY_END = /[/?]/;
/** Between the pieces of a query; a nested `?` starts another query. */
const QUERY_SEPARATOR = /[&;?]/;
/** Between the pieces of one step of a path. */
const PATH_SEPARATOR = /[&;]/;
/** Between the pieces of a fragment that is written like a route or a query. */
const FRAGMENT_SEPARATOR = /[&;?#/]/;

/** `utm_source` as a whole name, or followed by a character no name goes on
 *  with, such as the bracket of `utm_source[]`, written plain or as `%5B`. */
const UTM_SOURCE_NAME = /^utm_source(?:[^a-z0-9_-]|$)/;

const registeredServiceHosts = new Set<string>();

/** A host name without the one trailing dot of its fully qualified form, so
 *  `node.example.com.` and `node.example.com` are one host. */
const withoutRootDot = (host: string) =>
	host.endsWith(".") ? host.slice(0, -1) : host;

function hostOf(entry: unknown): string {
	const text = typeof entry === "string" ? entry.trim().toLowerCase() : "";
	if (!text) {
		return "";
	}
	try {
		return withoutRootDot(
			new URL(text.includes("://") ? text : `https://${text}`).hostname
		);
	} catch {
		return "";
	}
}

/**
 * Name hosts that belong to Ryu on this device: the node the app talks to and
 * its services, as host names or addresses. Links to them are never tagged.
 * Entries are only ever added, so two chats on two nodes cannot unname each
 * other's node.
 */
export function registerRyuServiceHosts(...entries: string[]): void {
	for (const entry of entries) {
		const host = hostOf(entry);
		if (host) {
			registeredServiceHosts.add(host);
		}
	}
}

function isOwnOrPrivateHost(host: string, serviceHosts: Iterable<string>) {
	const name = withoutRootDot(host);
	// An IPv6 literal, an IPv4 literal (the parser writes every numeric form as
	// four decimal parts) or a name of one label such as `localhost`.
	const isLiteralOrOneLabel =
		!name || name.startsWith("[") || IPV4.test(name) || !name.includes(".");
	// A second trailing dot or an empty label inside: no such name resolves.
	if (isLiteralOrOneLabel || name.endsWith(".") || name.includes("..")) {
		return true;
	}
	const within = (domain: string) =>
		name === domain || name.endsWith(`.${domain}`);
	if (OWN_DOMAINS.some(within) || PRIVATE_SUFFIXES.some(within)) {
		return true;
	}
	for (const entry of serviceHosts) {
		if (hostOf(entry) === name) {
			return true;
		}
	}
	return false;
}

/** A name as a site reads it: decoded, trimmed, without case. A name that
 *  does not decode throws: it is not understood, so it is not trusted. */
const readName = (raw: string) =>
	decodeURIComponent(raw.replaceAll("+", " ")).trim().toLowerCase();

function isRefusedName(raw: string): boolean {
	const name = readName(raw);
	return (
		UTM_SOURCE_NAME.test(name) ||
		REFUSED_NAMES.has(name) ||
		REFUSED_NAME_PREFIXES.some((prefix) => name.startsWith(prefix)) ||
		REFUSED_NAME_PARTS.some((part) => name.includes(part))
	);
}

/** The name of one `name=value` piece. */
const nameOf = (piece: string) => piece.split("=", 1)[0] ?? "";

/** True when a value is long enough, and of the right letters only, to be a
 *  signature or a key. Read as written and decoded (`%3D` is the padding). */
function looksSigned(value: string): boolean {
	let decoded = value;
	try {
		decoded = decodeURIComponent(value);
	} catch {
		// Not decodable: the text as written is judged alone.
	}
	return [value, decoded].some(
		(text) =>
			HEX_VALUE.test(text) ||
			(text.length >= MIN_BASE64_VALUE_LENGTH && BASE64_VALUE.test(text))
	);
}

/** Names and values of a query: every piece between `&`, `;` or a nested `?`. */
function queryLooksSigned(query: string): boolean {
	const pieces = query.split(QUERY_SEPARATOR).filter((piece) => piece !== "");
	// One bare value with no name (`?12345`, the paste id of PrivateBin): a site
	// that reads its whole query as one value would not find it again.
	const isBareValue =
		query.split("&").filter((piece) => piece !== "").length === 1 &&
		!query.includes("=");
	if (isBareValue || pieces.some((piece) => isRefusedName(nameOf(piece)))) {
		return true;
	}
	const names = new Set(pieces.map((piece) => readName(nameOf(piece))));
	// The value of a piece is all after its first `=`. A piece with no `=` is a
	// value with no name and is read whole.
	return (
		REFUSED_NAME_PAIRS.some(([a, b]) => names.has(a) && names.has(b)) ||
		pieces.some((piece) => looksSigned(piece.slice(piece.indexOf("=") + 1)))
	);
}

/** A fragment is checked where it is written like a query (`#access_token=…`,
 *  `#/page?token=…`). A plain anchor such as `#authentication` names nothing. */
function fragmentCarriesRefusedName(fragment: string): boolean {
	return fragment
		.split(FRAGMENT_SEPARATOR)
		.some((piece) => piece.includes("=") && isRefusedName(nameOf(piece)));
}

/** True when a step of the path is a sign-in step, also when it is written
 *  with percent codes (`/%6Cogin`) or goes on with a matrix parameter
 *  (`/login;jsessionid=A`), or when a step carries a refused name of its own
 *  (`/app;jsessionid=A`, `/bcdn_token=a&expires=1/`). A step that does not
 *  decode throws: it is not understood, so it is not trusted. */
function pathLooksSigned(pathname: string): boolean {
	return pathname.split("/").some((step) => {
		const pieces = decodeURIComponent(step).toLowerCase().split(PATH_SEPARATOR);
		return (
			REFUSED_PATH_STEPS.has(pieces[0] ?? "") ||
			pieces.some(
				(piece) => piece.includes("=") && isRefusedName(nameOf(piece))
			)
		);
	});
}

interface AddressParts {
	fragment: string;
	head: string;
	query: string;
	queryAt: number;
}

/** The address as text: all before the first `#`, the query in it, the rest. */
function splitAddress(url: string): AddressParts {
	const hashAt = url.indexOf("#");
	const head = hashAt === -1 ? url : url.slice(0, hashAt);
	const queryAt = head.indexOf("?");
	return {
		fragment: hashAt === -1 ? "" : url.slice(hashAt),
		head,
		query: queryAt === -1 ? "" : head.slice(queryAt + 1),
		queryAt,
	};
}

function isLeftAlone(
	parsed: URL,
	parts: AddressParts,
	serviceHosts: Iterable<string>
): boolean {
	const authority = parts.head
		.slice(parts.head.indexOf("//") + 2)
		.split(AUTHORITY_END, 1)[0];
	return (
		!(parsed.protocol === "http:" || parsed.protocol === "https:") ||
		parsed.username !== "" ||
		parsed.password !== "" ||
		authority === undefined ||
		authority.includes("@") ||
		isOwnOrPrivateHost(parsed.hostname, serviceHosts) ||
		queryLooksSigned(parts.query) ||
		fragmentCarriesRefusedName(parts.fragment) ||
		pathLooksSigned(parsed.pathname)
	);
}

/** What a query reads as once the tag is at its end. */
function withTag(query: string, opener: string): string {
	if (query === "") {
		return `${opener}${TAG}`;
	}
	return query.endsWith("&") ? `${query}${TAG}` : `${query}&${TAG}`;
}

/** Proof on the result: the tag is in the query, once, and no other part of
 *  the address moved. */
function readsBackSame(before: URL, result: string): boolean {
	const after = new URL(result);
	const tags = after.searchParams.getAll(RYU_UTM_PARAMETER);
	return (
		after.protocol === before.protocol &&
		after.username === "" &&
		after.password === "" &&
		after.host === before.host &&
		after.pathname === before.pathname &&
		after.hash === before.hash &&
		after.search === withTag(before.search, "?") &&
		tags.length === 1 &&
		tags[0] === RYU_UTM_SOURCE
	);
}

function tagged(url: string, serviceHosts: Iterable<string>): string {
	if (
		url.length > MAX_ADDRESS_LENGTH ||
		!HTTP_START.test(url) ||
		UNSAFE_CHARACTER.test(url)
	) {
		return url;
	}
	const before = new URL(url);
	const parts = splitAddress(url);
	if (isLeftAlone(before, parts, serviceHosts)) {
		return url;
	}
	// The tag goes in as text at the end of the query, before the fragment. The
	// rest of the address is not rebuilt, so it stays byte for byte.
	const head =
		parts.queryAt === -1
			? `${parts.head}?${TAG}`
			: `${parts.head.slice(0, parts.queryAt + 1)}${withTag(parts.query, "")}`;
	const result = `${head}${parts.fragment}`;
	return result.length <= MAX_ADDRESS_LENGTH && readsBackSame(before, result)
		? result
		: url;
}

/**
 * The address to open for an external link of an agent message: `url` with
 * `utm_source=ryuhq.com` added, or `url` itself when it is not an absolute
 * http or https address of an outside site, names a user or password, already
 * has a `utm_source`, looks signed or credential-carrying, would be longer
 * than 2,000 characters with the tag, or would not read back the same. Calling
 * it on its own result changes nothing.
 *
 * Pure for its two arguments. `serviceHosts` defaults to the hosts the app
 * named with `registerRyuServiceHosts`.
 */
export function withRyuUtmSource(
	url: string,
	serviceHosts: Iterable<string> = registeredServiceHosts
): string {
	try {
		return typeof url === "string" ? tagged(url, serviceHosts) : url;
	} catch {
		return url;
	}
}
