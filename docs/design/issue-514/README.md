# Issue #514 — data-driven fighters: the animation viewer

Evidence for the registry-driven viewer. Every capture is a full-viewport
screenshot taken with real Chrome input from the capture script
`scene-lab/tests/capture-issue-514.mjs` (local run, `npm run build` output,
RU locale unless noted). The registry holds three fighters: the Boxer, the
Worker and the campaign Officer (walk-only, `art.reactions: 'idle'`).

## What the shots show

- `officer-idle-start-*` — the Officer's live idle preview opened by the deep
  link `?char=officer&id=idle` on 1366×768, 390×844 and 320×568. The actor
  stands on its declared seat, the status line reports `officer-0`, the whole
  workspace fits the viewport.
- `officer-idle-second-cel-1366x768.png` — the same scene at the end of the
  timeline: the declared two-cel idle clip has switched to `officer-1`
  (t 1.192 s), so the descriptor timing drives the drawing.
- `officer-walk-fwd-*` — `?char=officer&id=walkFwd`: mid-stride walk C cel
  (`officer-5`), root moved +195 px, the clip comes from the walk descriptor
  (#504). All three viewports.
- `officer-walk-back-1366x768.png` — the reverse entry `walkBack`: root −195 px,
  the same registered cels rewind instead of mirroring.
- `officer-via-selector-1366x768.png` — switching to the Officer through the
  character selector rebuilds playback on his first scene (Стойка).
- `reference-boxer-cards-1366x768.png` — the reference derives one section per
  registered fighter: the Boxer section keeps its canvas cards with real
  strike frames, commands and guide copy.
- `reference-worker-threats-1366x768.png` — the Worker section keeps the
  curated threat/answer card form.
- `reference-officer-empty-1366x768.png` — a fighter without attacks shows an
  understandable empty move group instead of cards.
- `officer-hitboxes-zoom2-*` — hitbox and anchor overlays resolve through the
  Officer's own geometry family at 2× zoom.
- `officer-idle-en-1366x768.png` — the EN-locale pass renders the same preview.

## Registry-discovery proof

Unit tests (`scene-lab/tests/animation-viewer.test.ts`) define a custom
registry with an added walk-only fighter and assert the viewer gains the entry,
the declared walk clips and the declared seat without viewer changes; a
defenseless partner removes the block outcome. The selector spec asserts the
option values `['boxer', 'worker', 'officer']` come from the registry.
