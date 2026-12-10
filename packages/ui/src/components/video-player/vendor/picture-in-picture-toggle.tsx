"use client";

import { useLiteralMessages } from "@ryu/i18n/react";
import { memo } from "react";
import { PictureInPicture2Icon, PictureInPictureIcon } from "lucide-react";

import { Button } from "@ryu/ui/components/button";

import { useControlsOptions } from "./controls-context";
import { usePlayerActions, usePlayerValue } from "./player-context";

/**
 * Firefox n'implémente pas l'API standard et l'iPhone n'a pas de
 * Picture-in-Picture du tout : `canPictureInPicture` est faux plus souvent
 * qu'ailleurs. Le bouton reste là, grisé, comme les autres.
 */
export const PictureInPictureToggle = memo(function PictureInPictureToggle() {
  const tl = useLiteralMessages();
  const { pictureInPicture } = useControlsOptions();
  const canPictureInPicture = usePlayerValue((state) => state.canPictureInPicture);
  const isPictureInPicture = usePlayerValue((state) => state.isPictureInPicture);
  const { togglePictureInPicture } = usePlayerActions();

  if (!pictureInPicture.enabled) return null;

  return (
    <Button
      variant="ghost"
      size="icon"
      disabled={!canPictureInPicture}
      onClick={togglePictureInPicture}
      // Ryu change: one label for both states, with the state in
      // `aria-pressed`, so the control needs no copy outside the catalog.
      aria-label={tl("Picture in picture")}
      aria-pressed={isPictureInPicture}
      // Ryu change: a hook for the wrapper, which drops this button first when
      // the bar is too narrow for every control.
      data-player-control="pip"
    >
      {isPictureInPicture ? <PictureInPictureIcon /> : <PictureInPicture2Icon />}
    </Button>
  );
});

// test-exempt: vendored videocn player (MIT), kept close to upstream; exercised through ../video-player.test.tsx
