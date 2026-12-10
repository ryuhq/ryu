"use client";

import { createNativeEngine } from "./native-engine";
import type { PlayerEngine, SourceType } from "./player-engine";

/**
 * The source type read from the URL: `.m3u8` is HLS, `.mpd` is DASH, anything
 * else is a file the browser plays on its own. The query string and the hash
 * are ignored, so a signed URL keeps its type.
 */
export function detectSourceType(src: string): SourceType {
  const path = (src.split(/[?#]/)[0] ?? "").toLowerCase();
  if (path.endsWith(".m3u8")) return "hls";
  if (path.endsWith(".mpd")) return "dash";
  return "native";
}

/**
 * Ryu change: upstream hands HLS and DASH to a Shaka engine. Ryu does not ship
 * `shaka-player`, so every source goes to the native engine. A browser that
 * plays HLS itself (WebKit) still does; elsewhere the element reports
 * "unsupported" and the host shows its own fallback.
 */
export function resolveEngine(src: string, type?: SourceType): PlayerEngine {
  return createNativeEngine(type ?? detectSourceType(src));
}

// test-exempt: vendored videocn player (MIT), kept close to upstream; exercised through ../video-player.test.tsx
