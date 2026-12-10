"use client";

import { useLiteralMessages } from "@ryu/i18n/react";
import { memo } from "react";
import { PauseIcon, PlayIcon } from "lucide-react";

import { Button } from "@ryu/ui/components/button";

import { useControlsOptions } from "./controls-context";
import { usePlayerActions, usePlayerValue } from "./player-context";

/**
 * Un seul bouton, dont le libellé change — et pas d'`aria-pressed`. « Pause »
 * décrit ce que le bouton va faire ; un état pressé décrirait ce qu'il est, et
 * les deux ensemble se contredisent à l'oreille : « Pause, activé ».
 */
export const PlayToggle = memo(function PlayToggle() {
  const tl = useLiteralMessages();
  const { play, keyboard } = useControlsOptions();
  const paused = usePlayerValue((state) => state.paused);
  const { togglePlay } = usePlayerActions();

  if (!play.enabled) return null;

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={togglePlay}
      aria-label={paused ? tl("Play") : tl("Pause")}
      aria-keyshortcuts={keyboard.enabled ? "k" : undefined}
    >
      {paused ? <PlayIcon className="fill-current" /> : <PauseIcon className="fill-current" />}
    </Button>
  );
});

// test-exempt: vendored videocn player (MIT), kept close to upstream; exercised through ../video-player.test.tsx
