# Issue #823 — Visual comparison notes

References are the pinned `handoff/versus/stacked-b-v1` images at
`1a1fa8bf49f6e0b3a1922023d44ebc44d5bff17c`:
`b-stacked-desktop.jpg` (1366×768, P1 ready, P2 choosing, Shopfront),
`b-stacked-ready.jpg` (both ready, Shopfront), and `b-stacked-phone.jpg`
(390×844, paired sports panel above controls). After captures are from
`0631683` (with the 200% zoom review fixes); before captures are `5808381`.

## Desktop — 1366×768, ru, P1 ready / both ready

Captured: `after/desktop-p1-ready-1366x768-ru.png`,
`after/desktop-both-ready-1366x768-ru.png` (before pair in `before/`).

- **Upper composition**: three comic panels fill the upper area at the
  reference proportions — P1 portrait ~0.88fr, centre arena ~1.44fr with the
  paper caption band carrying the small `АРЕНА` label and big localized
  title `У МАГАЗИНА`, P2 portrait ~0.88fr. Panel borders, offset ink shadows
  and dark dotted/inked tableau texture match the reference structure.
  Portraits use the shipped `boxer-0` / `worker-0` portraits facing one
  another, cropped inside each panel with the status chips top-left/top-right
  (`✓ ГОТОВ` on the seat colour, `ВЫБИРАЕТ` on dark ink).
- **Fighter row**: sits directly below the panels and is split into the left
  `БОЙЦЫ` heading, the compact shared roster tiles (`Боксёр`, `Рабочий`,
  `Участковый`) with seat markers and ready check marks, and the right
  action group. Pick actions are solid seat-coloured buttons (`P2 · ГОТОВ`),
  ready actions switch to a dark outlined `✓ ГОТОВ` state with a visible
  `ИЗМЕНИТЬ` action beside them; the status chips and roster check marks
  carry the same ready state without moving the composition.
- **Arena row**: spans below the fighter row with the left `АРЕНА · P1`
  heading and the full-width horizontal thumbnail row. All seven shipped
  arenas plus `? СЛУЧАЙНАЯ АРЕНА` are visible together at 1366×768 without
  scrolling. The selected Shopfront tile is amber with ink text; unselected
  tiles are dark with paper labels. The footer shows `Ждём P2` / `Бойцы
  готовы`, `НАЗАД`, and `НАЧАТЬ БОЙ`; Start changes from muted dark grey to
  amber when enabled.
- **Ready-state continuity**: comparing `desktop-p1-ready` to
  `desktop-both-ready`, the three panels and both selector rows remain in the
  same position and size; only status text/colour, the roster check mark,
  the footer instruction and the Start state change. The header title
  switches from `ВЫБОР БОЙЦОВ` to `ВЫБОР АРЕНЫ` as in the existing unified
  behavior.

## Portrait — 390×844, ru (reference lineup) and en

Captured: `after/phone-picking-390x844-ru.png` (Boxer vs Officer, Precinct
Office, matching the portrait reference lineup and arena),
`after/phone-p1-ready-390x844-en.png`,
`after/phone-both-ready-390x844-en.png`.

- The arena preview stacks above the paired character panels; the panel row
  matches the reference with P1 on the left (amber) and P2 on the right
  (blue), each with its own status chip and nameplate with device label.
- Controls below mirror the reference order: `БОЙЦЫ` heading, compact
  three-tile roster row, two ready/change action groups, then `АРЕНА · P1`
  with the locally scrolling thumbnail row and footer (`Ждём P2` / `Изменить`
  etc., `НАЗАД`, `НАЧАТЬ БОЙ`).
- The production roster tile keeps a visible portrait crop above its label,
  the selected arena tile keeps the amber highlight, and the selected
  thumbnail is scrolled into view in the row.

## Short landscape — 844×390

Captured: `after/short-landscape-p1-ready-844x390-ru.png` and
`after/short-landscape-both-ready-844x390-ru.png`.

- The three upper panels remain side by side, then the fighter row and arena
  row sit as two compact columns below (the mockup's short-landscape
  variation). Both rows and Start remain inside the 390px height; the selected
  arena and its title stay visible, and the roster/arena rows scroll locally
  when their catalogs exceed their column.

## Additional viewports and states

- `tablet-768x1024-ru.png`: portrait stacking of preview above the paired
  portraits, with the full-width controls below and the larger preview
  readable.
- `narrow-320x568-ru.png` / `narrow-both-ready-320x568-ru.png`: compact
  portrait; preview, paired portraits, roster, actions, arena row and footer
  all remain inside 568px with no page overflow; the longest names wrap and
  the full selected title stays in the centre caption.
- `fullhd-1920x1080-ru.png`: the same composition scales up cleanly; all
  shipped arena names fit the wider row.
- `cpu-pick-*` / `cpu-both-ready-1366x768-ru.png` and
  `cpu-pick-390x844-en.png`: the P2 panel carries `CPU · <fighter>` in its
  nameplate and its status chip; the ready action reads `CPU · ГОТОВ` and the
  roster tile carries the CPU marker. The shared tile shows both markers
  (`P1 ✓` and `CPU ✓`) when both seats select the same fighter.

## Accepted differences from the illustrative mockup

- **Localized strings and header roles**: production uses the existing
  localized phase title (`ВЫБОР БОЙЦОВ` / `ВЫБОР АРЕНЫ`, EN equivalents),
  brand kicker and lineup on the paper header strip, with the existing
  `МЕНЮ` exit in the header and the explicit `НАЗАД` action in the arena
  footer. The mockup's `МАТЧ PVP` / header Back wording is mockup copy.
- **Full shipped arena names**: production has no short tile labels; tiles
  show the complete localized names (`ДВОР У УЧАСТКОВОГО`, `КАБИНЕТ
  НАЧАЛЬНИКА МФЦ`, `PUBLIC SERVICES CENTER QUEUE`, etc.). Tiles therefore
  use a wider minimum width than the mockup's short labels; fewer tiles are
  visible at once on phone widths and the row scrolls locally, revealing the
  selected tile. On compact 320px/short-landscape layouts the label clamps to
  two lines with ellipsis while the full name remains in the centre detail
  caption (and the title attribute).
- **Separate change affordance**: the production screen keeps the #822
  `Готов` lock button plus a separate change/cancel action (`ИЗМЕНИТЬ` on
  desktop, compact pencil icon with localized aria-label/title at narrow
  widths), whereas the mockup folds change into the same button. This keeps
  the existing keyboard/pad/device ownership and ready-lock contracts.
- **Portrait framing**: the shipped `boxer-0` / `worker-0` / `officer-0`
  portrait art is full-body and framed with `object-fit: contain` inside a
  larger bleed box; the mockup uses generated bust crops. Figures remain
  prominent in the same panel positions and facing directions.
- **Palette/texture**: the production comic tokens (`--ink`, `--paper`,
  `--rust`, `--p1`, `--p2`) and CSS dot/diagonal/ink gradients are used
  instead of shipping the mockup's generated texture image; no new art or
  LFS objects were added.

## 200% zoom findings — fixes and evidence

Independent review of `661b567` found the 195×422 and 683×384 zoom
compositions broken; `0631683` resolves them and commits dedicated evidence.

- **195×422 (390×844 at 200%)**: the preview image and both portrait art rows
  now keep a 56px minimum height (with `object-fit: cover` fill against the
  195-wide panels) and the arena caption never shrinks the image row. The two
  panels keep the status chip clear above the nameplate. The four 44×44
  actions form a 2×2 grid (ready above change per seat) with full labels
  `✓ Готов` / `P2 · Готов` / `Изменить` / `Отмена` (RU) and `✓ Ready` /
  `P2 · Ready` / `Change` / `Cancel` (EN), no overlap and no ellipsis.
  Full fighter names (`Участковый`, `Рабочий`, `Officer`, `Worker`) and
  device/source labels fit the 89px panels. The narrow reflow scrolls
  vertically (~141px total) instead of clipping art or controls; horizontal
  overflow remains zero and all actions are reachable after scrolling.
  Evidence: `after/zoom-195x422-ru.png`, `after/zoom-195x422-en.png` (full
  page at 195×422).
- **683×384 (1366×768 at 200%)**: short-landscape ready buttons wrap instead
  of ellipsizing, the narrow short-landscape dock gets a wider left column,
  and the `CPU ·`/seat prefix is no longer hidden, so the CPU confirm action
  reads `CPU · Готов` / `CPU · Ready` (two lines inside 44px) with no clipped
  text or overlapping controls. Evidence: `after/zoom-683x384-ru.png`,
  `after/zoom-683x384-en.png`.
- **320×568 minor note**: the longest portrait caption now uses a 16px
  minimum with tighter padding, keeping the preview image at ~57px instead of
  ~35px. All standard after captures were re-taken at `0631683`.
- **Test coverage**: `versus-stacked-layout.spec.ts` now asserts minimum art
  heights, chip/nameplate clearance, full fighter name/source fit without
  ellipsis, four non-overlapping 44×44 action rects with text-fit checks,
  visible CPU prefix and visible change labels at 195×422, vertical reflow
  reachability, and the full label/CPU-prefix checks at 683×384 in RU and EN.
  The fixture zoom test was updated for vertical reflow at 195×422 while
  keeping horizontal overflow at zero.

## Self-review corrections before visual review

- Fixed arena label mid-word breaks by sizing tiles and padding so the
  longest shipped words (`УЧАСТКОВОГО`, `НАЧАЛЬНИКА`) fit whole at 16px.
- Raised the compact roster card height so its portrait remains visible;
  fixed ready-button label truncation by sizing the action group and keeping
  `✓ ГОТОВ` compact in the ready state.
- Fixed the 390px phone header overlap by hiding the brand/lineup meta at
  narrow portrait widths, matching the reference's two-part header.
- Restored full roster labels in short landscape and prevented clipping at
  the 683×384 / 195×422 200% zoom equivalents (including body min-width and
  compact action sizing).
- Checked the 200% zoom viewports, rotation with P1 locked, longer fixture
  catalog, and unavailable-art fallbacks in automated browser tests; all
  visible controls are reachable inside the viewport.
