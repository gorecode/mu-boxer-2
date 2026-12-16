# Issue #823 — Stacked comic layout B on the Versus selector

Before/after evidence for the production Versus entry (`game.html` → Versus).
Captures are full-viewport Chromium screenshots at device scale factor 1,
taken through the shipped menu entry with the shipped fighter and arena
catalogs.

- **before** — `58083815f484d7658b0372963a270565bb979bcd` (`main` before #823):
  the unified #822 selector kept the fighter stage/dock on the left and the
  arena preview/list on the right; P1/P2 portraits shared one stage and the
  compact fighter row sat beside, not above, the arena row.
- **after** — `0631683cb18674860a6bad6041466bd2bfb35f53` (implementation
  commit; earlier layout commit `d6a63ff`, plus 200% zoom review fixes): three
  upper comic panels (P1 portrait, 16:9 arena preview with localized caption,
  P2 portrait), the compact shared fighter row with ready/change actions
  below, and the full-width arena thumbnail row with instruction, Back and
  Start beneath it. Portrait stacks the preview above the paired portraits;
  short landscape places the two selector rows side by side; an already-ready
  seat keeps the upper composition and both rows in place. At 200% zoom the
  preview/portrait art keeps a 56px minimum height, the four 44×44 actions use
  a full-label 2×2 layout at 195×422 with vertical reflow, and 683×384 keeps
  complete ready labels including the `CPU ·` prefix.

## Pinned references

- [Handoff and playable mockup](https://github.com/gorecode/mu-boxer-2/tree/1a1fa8bf49f6e0b3a1922023d44ebc44d5bff17c/handoff/versus/stacked-b-v1)
- [Stacked desktop while P2 is choosing](https://github.com/gorecode/mu-boxer-2/blob/1a1fa8bf49f6e0b3a1922023d44ebc44d5bff17c/handoff/versus/stacked-b-v1/b-stacked-desktop.jpg)
- [Stacked desktop with both fighters ready](https://github.com/gorecode/mu-boxer-2/blob/1a1fa8bf49f6e0b3a1922023d44ebc44d5bff17c/handoff/versus/stacked-b-v1/b-stacked-ready.jpg)
- [Portrait mockup](https://github.com/gorecode/mu-boxer-2/blob/1a1fa8bf49f6e0b3a1922023d44ebc44d5bff17c/handoff/versus/stacked-b-v1/b-stacked-phone.jpg)
- [Before fighter select](https://github.com/gorecode/mu-boxer-2/blob/1a1fa8bf49f6e0b3a1922023d44ebc44d5bff17c/handoff/versus/stacked-b-v1/before-fighters-desktop.jpg) · [Before arena select](https://github.com/gorecode/mu-boxer-2/blob/1a1fa8bf49f6e0b3a1922023d44ebc44d5bff17c/handoff/versus/stacked-b-v1/before-arena-desktop.jpg) · [Before arena portrait](https://github.com/gorecode/mu-boxer-2/blob/1a1fa8bf49f6e0b3a1922023d44ebc44d5bff17c/handoff/versus/stacked-b-v1/before-arena-phone.jpg)

## Captured pairs

All images are full viewport. `before/` is the `5808381` production build;
`after/` is `0631683` with the stacked layout B and zoom fixes.

| Capture | Viewport | Locale | State |
| --- | --- | --- | --- |
| `desktop-p1-ready-1366x768-ru` | 1366×768 | ru | Two humans, P1 Boxer ready, P2 Worker choosing, Shopfront previewed (matches stacked desktop reference) |
| `desktop-both-ready-1366x768-ru` | 1366×768 | ru | Two humans, Boxer vs Worker both ready, Shopfront selected, Start enabled (matches ready reference) |
| `phone-picking-390x844-ru` | 390×844 | ru | Two humans, Boxer vs Officer choosing, Precinct Office previewed (matches portrait reference) |
| `phone-p1-ready-390x844-en` | 390×844 | en | Two humans, P1 Boxer ready, P2 Worker choosing, Outside the Shop previewed |
| `phone-both-ready-390x844-en` | 390×844 | en | Two humans, Boxer vs Worker both ready, Outside the Shop selected, Start enabled |
| `short-landscape-p1-ready-844x390-ru` | 844×390 | ru | Short landscape, P1 Boxer ready, P2 Worker choosing, Shopfront previewed |
| `short-landscape-both-ready-844x390-ru` | 844×390 | ru | Short landscape, both ready, Shopfront selected, Start enabled |
| `tablet-768x1024-ru` | 768×1024 | ru | Portrait tablet, P1 Boxer ready, P2 Worker choosing, Shopfront previewed |
| `narrow-320x568-ru` | 320×568 | ru | Narrow portrait, P1 Boxer ready, P2 Worker choosing, Shopfront previewed |
| `narrow-both-ready-320x568-ru` | 320×568 | ru | Narrow portrait, both ready, Shopfront selected, Start enabled |
| `fullhd-1920x1080-ru` | 1920×1080 | ru | Full desktop, P1 Boxer ready, P2 Worker choosing, Shopfront previewed |
| `cpu-pick-1366x768-ru` | 1366×768 | ru | Against CPU, P1 Boxer confirmed, CPU opponent Worker choosing, Shopfront previewed |
| `cpu-both-ready-1366x768-ru` | 1366×768 | ru | Against CPU, P1 Boxer and CPU Boxer both ready, Shopfront selected, Start enabled |
| `cpu-pick-390x844-en` | 390×844 | en | Against CPU, P1 Worker confirmed, CPU opponent Officer choosing, Yard by the Precinct previewed |

Each capture has the same filename under `before/` and `after/`. The capture
script drives the real menu entry and real pointer/keyboard selection; the
screenshots are the final rendered screen after fonts and visible images
settled.

## 200% zoom after-fix evidence

These four full-page captures address the independent review findings for
`661b567` at the 200% zoom equivalents. `zoom-195x422-*` are full-page at the
195×422 viewport (the narrow reflow scrolls vertically by ~141px while keeping
zero horizontal overflow; the first viewport shows the header, both panels and
all four action controls, then the arena row scrolls in). `zoom-683x384-*` fit
the full short-landscape screen.

| Capture | Viewport | Locale | State |
| --- | --- | --- | --- |
| `after/zoom-195x422-ru.png` | 195×422 full page | ru | Two humans, P1 Officer (`Участковый`) ready, P2 Worker (`Рабочий`) choosing, longest arena title `Кабинет начальника МФЦ` in the center caption; four full-label actions in a 2×2 grid |
| `after/zoom-195x422-en.png` | 195×422 full page | en | Two humans, P1 Officer ready, P2 Worker choosing, longest arena title `Public Services Center Queue`; full English action labels |
| `after/zoom-683x384-ru.png` | 683×384 | ru | Against CPU pick open: P1 Boxer ready, CPU opponent Worker, confirm action reads `CPU · Готов` without clipping |
| `after/zoom-683x384-en.png` | 683×384 | en | Against CPU pick open: P1 Boxer ready, CPU opponent Worker, confirm action reads `CPU · Ready` without clipping |

## What changed

- **Screen structure** (`scene-lab/src/game/versus-select-screen.tsx`): the
  upper `.versus-select-stage` holds the P1 portrait, the arena preview
  (moved from the lower arena section into the centre panel) and the P2
  portrait. The fighter dock holds the heading, compact shared roster and
  both ready/change action groups. The arena section holds the heading,
  full-width scrolling thumbnail row and instruction/Back/Start footer.
- **Shared state and behavior ownership** (`scene-lab/src/game/versus-select.ts`)
  is unchanged from #822; the existing IDs, event contracts, Random, Back,
  reconnect, CPU and launch flows remain in place.
- **Cards and labels**: roster tiles keep shared portraits in one horizontal
  row, show both seat markers when both seats pick the same fighter, add a
  check mark when that seat is ready, and expose ready versus pick through
  text, check mark and colour. Arena tiles carry the shipped thumbnail plus
  full localized name; selection uses the amber P1 highlight, while fighter
  cursors stay bordered dark tiles in seat colours. Long arena rows scroll
  locally and keyboard/pointer selection scrolls the selected thumbnail into
  view.
- **Arena preview**: the centre panel keeps the shipped 16:9 thumbnail source
  (`object-fit: cover`) with a localized label (`Арена`/`Arena`) and full
  arena title (`#arena-preview-name`), split Random sample when Random is
  highlighted, and a localized fallback when the art fails. At 320×568 the
  longest portrait title uses a 16px caption so the preview image keeps 57px
  of height instead of collapsing under two caption lines.
- **Portrait/landscape**: portrait stacks the preview above the paired
  portraits, then the stacked fighter controls and arena controls. Short
  landscape (height ≤ 520) keeps the three panels above the two compact
  selector rows side by side. Narrow zoomed viewports compact the screen
  without page overflow. All text entry points use the existing i18n bundles
  (new RU/EN keys for arena label, change, instruction hints and art
  fallbacks).
- **No new art, LFS pointers or `.github/` changes.** Background texture is
  existing CSS gradients/dots in the production palette.

## Verified by

- `npm run check` in `scene-lab/` on the merged head: typecheck, lint, 1980
  unit tests (1977 at the implementation commit before merging current main)
  and the production build passed.
- New `versus-stacked-layout.spec.ts`: production two-human flow across
  choosing, one ready, both ready, Back/edit recovery and launch; production
  CPU flow with keyboard/pointer labels and preview; touch production CPU
  trip on the mobile project; API-emulated Standard pad two-human route;
  viewport matrix 320×568, 390×844, 844×390, 768×1024, 1366×768, 1920×1080 in
  RU/EN with full-name detail title, selected-thumbnail reveal, touch targets
  and no overlap/clipping; rotation while P1 is locked; 200% zoom
  equivalents at 683×384 and 195×422; root text 200%; longer catalog local
  scroll; localized unavailable-art fallbacks.
- `versus-arena-select.spec.ts` (fixture and production-selector flows; the
  layout matrix/long-list/rotation assertions updated for layout B),
  `versus-select.spec.ts`, `versus-comic.spec.ts`, `laptop-layout.spec.ts`,
  `versus-roster.spec.ts`, `versus-roster-reveal.spec.ts`,
  `versus-pads.spec.ts`, `versus-back-levels.spec.ts`,
  `versus-escape.spec.ts`, `versus-menu.spec.ts`, and
  `versus-touch.spec.ts` (both projects).

Visual comparison notes and accepted differences are in
[`comparison.md`](comparison.md).
