// Windows/Linux caption buttons (minimize, maximize or restore, close).
//
// The windows are frameless (`decorations: false`), so the OS draws no caption
// buttons. tauri-plugin-decorum used to inject them, but its script reads
// `window.__TAURI__`, which only exists with `withGlobalTauri: true`; that is
// off on purpose (native-security-policy.test.ts), so decorum's script exits
// early and the window had no buttons at all. These buttons call the window API
// through `@tauri-apps/api`, which needs only the IPC bridge.
//
// macOS keeps its native traffic lights (window_chrome.rs) and never mounts this.
// The buttons stay physical under a right-to-left language, like the lights:
// minimize, maximize, close from left to right, pinned to the top-right corner.

import { useLiteralMessages } from "@ryu/i18n/react";
import { cn } from "@ryu/ui/lib/utils.ts";
import { getCurrentWindow, type Window } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { useAppSurface } from "@/src/contexts/app-surface-context.tsx";
import { invokeWhenReady, whenTauriReady } from "@/src/lib/tauri-ready.ts";

/** Matches the group so title-bar auto-hide can keep its peek up over it. */
export const CAPTION_BUTTONS_SELECTOR = "[data-window-caption-buttons]";

/** Hovering maximize this long opens the Windows 11 snap layouts flyout. */
const SNAP_OVERLAY_DELAY_MS = 620;

const isMacPlatform = navigator.userAgent.includes("Mac");

interface WindowCaptionButtonsProps {
	className?: string;
	maximized: boolean;
	onClose: () => void;
	onMaximizeHoverEnd?: () => void;
	onMaximizeHoverStart?: () => void;
	onMinimize: () => void;
	onToggleMaximize: () => void;
}

// Windows 11 caption metrics: 46 x 32 per button, 10px glyphs, a neutral hover
// fill, and the system red behind a white glyph on close.
const captionButtonClass =
	"inline-flex h-8 w-[46px] items-center justify-center rounded-md text-foreground outline-none transition-colors duration-(--duration-fast) hover:duration-0 focus-visible:ring-2 focus-visible:ring-ring";

/** The presentational group; `DesktopWindowCaptionButtons` wires it to Tauri. */
export function WindowCaptionButtons({
	className,
	maximized,
	onClose,
	onMaximizeHoverEnd,
	onMaximizeHoverStart,
	onMinimize,
	onToggleMaximize,
}: WindowCaptionButtonsProps) {
	const tl = useLiteralMessages();
	const maximizeLabel = maximized ? tl("Restore") : tl("Maximize");
	return (
		<div
			className={cn(
				"fixed top-4 right-2 z-[100] flex items-center",
				// Title-bar auto-hide tucks the buttons away with the bar
				// (`ryu-titlebar-hidden`, set by use-title-bar-auto-hide.ts).
				"transition-[opacity,translate] duration-200 ease-out [.ryu-titlebar-hidden_&]:pointer-events-none [.ryu-titlebar-hidden_&]:-translate-y-[calc(100%+1rem)] [.ryu-titlebar-hidden_&]:opacity-0",
				className
			)}
			data-window-caption-buttons=""
			dir="ltr"
		>
			<button
				aria-label={tl("Minimize")}
				className={cn(captionButtonClass, "hover:bg-muted active:bg-muted/70")}
				onClick={onMinimize}
				title={tl("Minimize")}
				type="button"
			>
				<CaptionGlyph kind="minimize" />
			</button>
			<button
				aria-label={maximizeLabel}
				className={cn(captionButtonClass, "hover:bg-muted active:bg-muted/70")}
				onClick={onToggleMaximize}
				onMouseEnter={onMaximizeHoverStart}
				onMouseLeave={onMaximizeHoverEnd}
				title={maximizeLabel}
				type="button"
			>
				<CaptionGlyph kind={maximized ? "restore" : "maximize"} />
			</button>
			<button
				aria-label={tl("Close")}
				className={cn(
					captionButtonClass,
					"hover:bg-destructive hover:text-white active:bg-destructive/90 active:text-white/80"
				)}
				onClick={onClose}
				title={tl("Close")}
				type="button"
			>
				<CaptionGlyph kind="close" />
			</button>
		</div>
	);
}

type CaptionGlyphKind = "close" | "maximize" | "minimize" | "restore";

/** 10px line glyphs drawn to the Segoe Fluent caption shapes, so the buttons
 *  look the same on Windows 10, Windows 11 and Linux without an icon font. */
function CaptionGlyph({ kind }: { kind: CaptionGlyphKind }) {
	return (
		<svg
			aria-hidden
			className="size-2.5"
			fill="none"
			stroke="currentColor"
			strokeWidth={1}
			viewBox="0 0 10 10"
		>
			{kind === "minimize" ? <path d="M0 5.5h10" /> : null}
			{kind === "maximize" ? (
				<rect height="9" rx="1" width="9" x="0.5" y="0.5" />
			) : null}
			{kind === "restore" ? (
				<>
					<rect height="7" rx="1" width="7" x="0.5" y="2.5" />
					<path d="M2.5 2.5v-1a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1" />
				</>
			) : null}
			{kind === "close" ? <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" /> : null}
		</svg>
	);
}

function withWindow(action: (win: Window) => Promise<unknown>): void {
	whenTauriReady()
		.then((ready) => (ready ? action(getCurrentWindow()) : undefined))
		.catch(() => undefined);
}

/**
 * The caption buttons for the desktop window on Windows and Linux. Renders
 * nothing on macOS, outside a native window, or in a plain browser (the e2e
 * harness), where there is no window to control.
 */
export function DesktopWindowCaptionButtons() {
	const { nativeWindowChrome } = useAppSurface();
	const enabled = nativeWindowChrome && !isMacPlatform;
	const [bridgeReady, setBridgeReady] = useState(false);
	const [maximized, setMaximized] = useState(false);
	const snapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		if (!enabled) {
			return;
		}
		let disposed = false;
		let unlisten: (() => void) | null = null;
		whenTauriReady()
			.then(async (ready) => {
				if (!ready || disposed) {
					return;
				}
				setBridgeReady(true);
				const win = getCurrentWindow();
				const sync = () => {
					win
						.isMaximized()
						.then((value) => {
							if (!disposed) {
								setMaximized(value);
							}
						})
						.catch(() => undefined);
				};
				sync();
				// Maximize, restore and snaps all arrive as resizes.
				const stop = await win.onResized(sync);
				if (disposed) {
					stop();
					return;
				}
				unlisten = stop;
			})
			.catch(() => undefined);
		return () => {
			disposed = true;
			unlisten?.();
		};
	}, [enabled]);

	useEffect(
		() => () => {
			if (snapTimer.current) {
				clearTimeout(snapTimer.current);
			}
		},
		[]
	);

	if (!(enabled && bridgeReady)) {
		return null;
	}

	const cancelSnapOverlay = () => {
		if (snapTimer.current) {
			clearTimeout(snapTimer.current);
			snapTimer.current = null;
		}
	};

	return (
		<WindowCaptionButtons
			maximized={maximized}
			onClose={() => withWindow((win) => win.close())}
			onMaximizeHoverEnd={cancelSnapOverlay}
			onMaximizeHoverStart={() => {
				cancelSnapOverlay();
				// Windows 11 snap layouts, through decorum's native command (the
				// plugin stays loaded for this; its injected buttons do not run).
				snapTimer.current = setTimeout(() => {
					withWindow((win) =>
						win
							.setFocus()
							.then(() => invokeWhenReady("plugin:decorum|show_snap_overlay"))
					);
				}, SNAP_OVERLAY_DELAY_MS);
			}}
			onMinimize={() => withWindow((win) => win.minimize())}
			onToggleMaximize={() => {
				cancelSnapOverlay();
				withWindow((win) => win.toggleMaximize());
			}}
		/>
	);
}
