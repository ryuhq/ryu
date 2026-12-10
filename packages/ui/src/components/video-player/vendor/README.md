# Vendored videocn player

Source: the `player` item of the videocn shadcn registry (https://videocn.dev),
MIT licensed, copyright Romain Caillé. See `LICENSE`.

Kept close to upstream so a later version can be diffed in. Lint and format
skip this folder (`biome.json`, `oxlint.config.ts`). Ryu changes are marked
`Ryu change:` in the code. In short:

- No `shaka-player`: every source plays through the native engine
  (`resolve-engine.ts`). HLS works where the browser plays it itself.
- The chapter menu is left out.
- Visible labels go through `useLiteralMessages`, and use strings already in
  the Ryu catalog. Spoken times use `Intl.DurationFormat`, the spoken volume
  `formatPercent`.
- `cn` comes from `@ryu/ui/lib/utils`, `Button` from `@ryu/ui/components/button`.
- Index access is guarded for `noUncheckedIndexedAccess`.
- The `player-backdrop` and `player-scrim` colours are theme tokens in
  `styles/globals/colors.css`.
- The volume slider's wrapper has `data-slot="video-player-volume-slider"`, so
  a narrow frame can hide it. The picture in picture button has
  `data-player-control="pip"` for the same reason.

Use `../video-player.tsx` (`VideoPlayer`), not `VideoCn` directly: it adds the
start screen and the failure card.
