/**
 * Recognises a link that points at a video, so chat can show it as a player
 * instead of a bare URL.
 *
 * Two kinds come back:
 * - `file`: a direct video file (`.mp4`, `.webm`, `.mov`, `.m4v`, `.ogv`) that
 *   the in-app player plays itself.
 * - `provider`: a page on YouTube, Vimeo or Loom. These play in the
 *   provider's own embed, loaded only after the reader presses play, so a
 *   transcript full of links does not load a stack of third-party iframes.
 *
 * Only `https:` links are accepted (plus `http:` for direct files on a local
 * host, where a dev server or Core serves them). Anything else returns null
 * and stays an ordinary link.
 */

export type VideoProvider = "loom" | "vimeo" | "youtube";

export interface ProviderVideoLink {
	/** The iframe address, with autoplay on: it only loads after a press. */
	embedUrl: string;
	id: string;
	kind: "provider";
	provider: VideoProvider;
	/** Portrait for YouTube Shorts, landscape for the rest. */
	shape: "landscape" | "portrait";
	/** A still from the provider's image host, when it has a public one. */
	thumbnailUrl?: string;
	/** The page the reader can open in the browser instead. */
	url: string;
}

export interface FileVideoLink {
	kind: "file";
	src: string;
}

export type VideoLink = FileVideoLink | ProviderVideoLink;

const FILE_EXTENSIONS = /\.(?:m4v|mov|mp4|ogv|webm)$/i;
const YOUTUBE_ID = /^[\w-]{11}$/;
const VIMEO_ID = /^\d{6,12}$/;
const LOOM_ID = /^[\da-f]{32}$/i;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function parse(href: string): URL | null {
	try {
		return new URL(href.trim());
	} catch {
		return null;
	}
}

function bareHost(url: URL): string {
	return url.hostname.toLowerCase().replace(/^(?:www\.|m\.)/, "");
}

/** `t=90`, `t=1m30s` or `start=90` → whole seconds, or 0. */
function startSeconds(url: URL): number {
	const raw = url.searchParams.get("t") ?? url.searchParams.get("start") ?? "";
	if (/^\d+s?$/.test(raw)) {
		return Number.parseInt(raw, 10);
	}
	const match = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
	if (!match) {
		return 0;
	}
	const [, h = "0", m = "0", s = "0"] = match;
	return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

function youtubeId(
	url: URL,
	host: string
): { id: string; shorts: boolean } | null {
	const segments = url.pathname.split("/").filter(Boolean);
	if (host === "youtu.be") {
		const id = segments[0] ?? "";
		return YOUTUBE_ID.test(id) ? { id, shorts: false } : null;
	}
	if (
		host !== "youtube.com" &&
		host !== "youtube-nocookie.com" &&
		host !== "music.youtube.com"
	) {
		return null;
	}
	if (segments[0] === "watch") {
		const id = url.searchParams.get("v") ?? "";
		return YOUTUBE_ID.test(id) ? { id, shorts: false } : null;
	}
	if (
		segments[0] === "shorts" ||
		segments[0] === "embed" ||
		segments[0] === "live"
	) {
		const id = segments[1] ?? "";
		return YOUTUBE_ID.test(id)
			? { id, shorts: segments[0] === "shorts" }
			: null;
	}
	return null;
}

function providerLink(url: URL): ProviderVideoLink | null {
	const host = bareHost(url);

	const youtube = youtubeId(url, host);
	if (youtube) {
		const start = startSeconds(url);
		const params = new URLSearchParams({ autoplay: "1", rel: "0" });
		if (start > 0) {
			params.set("start", String(start));
		}
		return {
			embedUrl: `https://www.youtube-nocookie.com/embed/${youtube.id}?${params}`,
			id: youtube.id,
			kind: "provider",
			provider: "youtube",
			shape: youtube.shorts ? "portrait" : "landscape",
			thumbnailUrl: `https://i.ytimg.com/vi/${youtube.id}/hqdefault.jpg`,
			url: url.href,
		};
	}

	if (host === "vimeo.com" || host === "player.vimeo.com") {
		const segments = url.pathname.split("/").filter(Boolean);
		const id = segments.find((segment) => VIMEO_ID.test(segment));
		if (!id) {
			return null;
		}
		return {
			embedUrl: `https://player.vimeo.com/video/${id}?autoplay=1&dnt=1`,
			id,
			kind: "provider",
			provider: "vimeo",
			shape: "landscape",
			url: url.href,
		};
	}

	if (host === "loom.com") {
		const segments = url.pathname.split("/").filter(Boolean);
		const id = segments[1] ?? "";
		if (
			!(
				(segments[0] === "share" || segments[0] === "embed") &&
				LOOM_ID.test(id)
			)
		) {
			return null;
		}
		return {
			embedUrl: `https://www.loom.com/embed/${id}?autoplay=1`,
			id,
			kind: "provider",
			provider: "loom",
			shape: "landscape",
			url: url.href,
		};
	}

	return null;
}

export function parseVideoLink(
	href: string | null | undefined
): VideoLink | null {
	if (!href) {
		return null;
	}
	const url = parse(href);
	if (!url || url.username || url.password) {
		return null;
	}
	const local = LOCAL_HOSTS.has(url.hostname.toLowerCase());
	if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
		return null;
	}
	if (FILE_EXTENSIONS.test(url.pathname)) {
		return { kind: "file", src: url.href };
	}
	return url.protocol === "https:" ? providerLink(url) : null;
}

const PROVIDER_NAMES = {
	loom: "Loom",
	vimeo: "Vimeo",
	youtube: "YouTube",
} as const satisfies Record<VideoProvider, string>;

/** Brand names stay in their own spelling in every language. */
export function videoProviderName(provider: VideoProvider): string {
	return PROVIDER_NAMES[provider];
}

/** True when an attachment is a video the player can try, by type or name. */
export function isVideoAttachment(attachment: {
	filename?: string;
	mimeType?: string;
}): boolean {
	if (attachment.mimeType?.toLowerCase().startsWith("video/")) {
		return true;
	}
	return FILE_EXTENSIONS.test(attachment.filename ?? "");
}
