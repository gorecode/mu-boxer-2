# Bandit cutscene-proportion fight drawings — first key preview (#1172)

The [game release package](../../../../handoff/fighters/bandit/proportions-v2/README.md) contains the revised standing and contact keys and the complete registered pose set. The evidence below describes the earlier five-key preview.

Status: **first key preview for review (`visual_required`) — NOT integrated into the game.**
This package delivers the first-preview stage requested by the updated `Implementation decision`
in issue #1172 (body updated and `blocked` label removed at `2026-12-26T01:00:39Z`; `agent:minimax-m4` issue label
had been removed by the previous worker at `2026-12-25T17:30:25Z`. Branch lease adopted non-force by `kimi-flash`
from tip `a1fb4f965e2cbec8d55064d8e9129183051db932` via adopt commit `6da8306e1e1beac32880cae869276377f2175bb8`).

Owner's implementation decision being executed here:

> Produce new registered Bandit fight drawings that carry the proportions of the manager's office face-off.
> Keep the current gameplay calibration as the baseline. The uniform-scale experiment in #1176 is reference evidence...
> Make and check the new standing and deep-crouch keys first, then a walk or guard transition and contact keys for
> one normal and one whole-body special... Capture a side-by-side contact sheet and a GIF before propagating the
> accepted geometry to the affected runtime frames... Review the first preview against the measured reference and
> the combat contract before expanding the frame set.

Per `agent-task` ("новые варианты сначала показываются автору; задача на предпросмотр заканчивается GIF, а не
включением невыбранного рисунка в игру") and the owner's explicit sequence above:

- **Nothing in runtime or handoff was modified.** `handoff/fighters/**`, `scene-lab/public/art/fight/**`,
  `manifest.json`, `combat-data.json`, `fighter-scale.ts` (`BANDIT_SCALE` stays `1.32`) and all move rules are untouched.
- PR #1176 remains open for this preview and **does not close #1172** yet. It returns `visual_required` so the
  runtime neither merges nor treats self-review as an independent pass.
- Integration into game Canvas, hit/hurt registration in `combat-data.json` and full in-game before/after captures
  belong to the **next stage after first-preview review**, once geometry and the open `near-straight` decision below
  are accepted.

## Quick links to review artefacts

- Paired grounded lineup, shipped vs new on one floor and one camera scale:
  [boards/paired-lineup-before-after.jpg](boards/paired-lineup-before-after.jpg)
- Cutscene face-off authority vs new same-camera lineup, with occluded landmarks marked:
  [boards/cutscene-vs-preview-lineup.jpg](boards/cutscene-vs-preview-lineup.jpg)
- Segment landmarks drawn on source points (frame-preflight evidence):
  [boards/segment-landmarks.jpg](boards/segment-landmarks.jpg)
- All five keys in both facings on one floor and scale:
  [boards/key-contact-sheet.jpg](boards/key-contact-sheet.jpg)
- Combat contract overlay (jab band vs standing/crouch/low-guard envelopes, near-straight hit choice, Belly Shove approved hit box):
  [boards/combat-contract-overlay.jpg](boards/combat-contract-overlay.jpg)

GIFs (1× and ×4 slow, shared palette, non-dither quantization, old vs new on one floor and clock):

| Animation | 1× GIF | ×4 slow GIF | Decoded contact sheets (1× / slow) |
| --- | --- | --- | --- |
| States `idle → crouch → low guard → crouch → idle` (old vs new beside Boxer) | [states-old-vs-new.gif](gifs/states-old-vs-new.gif) | [slow](gifs/states-old-vs-new-slow.gif) | [1× audit](audit/states-old-vs-new-decoded.jpg) · [slow audit](audit/states-old-vs-new-slow-decoded.jpg) |
| Normal contact `near-straight` (`idle → contact → hold → idle`) | [near-straight-preview.gif](gifs/near-straight-preview.gif) | [slow](gifs/near-straight-preview-slow.gif) | [1× audit](audit/near-straight-preview-decoded.jpg) · [slow audit](audit/near-straight-preview-slow-decoded.jpg) |
| Whole-body special `Belly Shove` (`belly-hit`) | [belly-shove-preview.gif](gifs/belly-shove-preview.gif) | [slow](gifs/belly-shove-preview-slow.gif) | [1× audit](audit/belly-shove-preview-decoded.jpg) · [slow audit](audit/belly-shove-preview-slow-decoded.jpg) |

Machine evidence and manifests:

- Frame preflight manifest and output: [preview.json](preview.json), [preflight.txt](preflight.txt) — `check_frames.py` **PASS**.
- Preview registration (manifest scale, effective scale, anchor, measured hurt band envelopes):
  [registration.json](registration.json). `preview.json` stores **effective** runtime draw scale `0.272` so
  `check_frames.py` compares segment lengths directly in runtime world px; `registration.json` stores
  `manifestScale = 0.272 / 1.32 = 0.20606061` for use with unchanged `BANDIT_SCALE = 1.32`.
- Generator provenance, job ids, byte-identity of source PNGs and rejected candidates:
  [sources.json](sources.json), prompts in [prompts/](prompts/) and blockout guides in [prompts/references/](prompts/references/).
- Landmark measurements: [landmark-measurements.json](landmark-measurements.json), hurt band and fist/belly geometry:
  [measured-geometry.json](measured-geometry.json).
- Live-module combat contract checks: `node assets/prototypes/gameplay/bandit-proportions-preview/verify-preview.mjs`
  → writes [verify-preview-output.json](verify-preview-output.json) with live connect windows on the current merged base.
- GIF decode and browser playback verification: [gif-verification.json](gif-verification.json).

## 1. Paired grounded reference and target derivation

### Cutscene authority (`scene-lab/public/art/bandit-final-v1.webp`, 1448×1086 image px)

Measured on grid overlays of the face-off (same method and landmarks preserved from predecessor's measurement,
with rows re-checked visually):

| Landmark (image row) | Boxer | Bandit | Bandit vs Boxer |
| --- | --- | --- | --- |
| Crown (hair tips / bald crown) | 233 | 209 | Bandit crown **24 px higher** (+3.4% of Boxer's 712 px hair-to-sole height) |
| Skull top under hair (Boxer) / bald crown | ~253 | 209 | — |
| Chin bottom | ~347 | 338 | Bandit chin ~9 px higher |
| Belt band centre | ~540 | ~542 | Belts **level** (0.4% apart) |
| Sole / floor contact | ~945 | **occluded by desk below ~row 565** | Legs and soles are **not readable** in cutscene |
| Head height (crown→chin) | hair→chin 114 px; skull→chin 94 px | 129 px | 1.13× Boxer hair→chin; 1.37× Boxer skull→chin |
| Chin→belt | ~193 px (347→540) | ~204 px (338→542) | ~1.06× |
| Outer sleeve/elbow span at row 420 | ~203 px (`x ≈ 182..385`) | ~443 px (`x ≈ 835..1278`, ±5 px per edge) | ~2.18× outer elbow span in face-off staging |

### Shipped fight art vs first-preview fight art (world units above anchor/floor line)

Convention matches handoff/manifest draw anchor on the floor line: `world height above floor = (anchorY − row) × effectiveScale`.

| Measure (world units) | Boxer `boxer-0` (`anchorY 495`, scale `1.19`) | Shipped Bandit `idle-a` (`anchorY 1518`, eff `0.245×1.32 = 0.3234`) | New first-preview Bandit (`anchor [875, 2309]`, eff `0.272`) |
| --- | --- | --- | --- |
| Bald/hair crown above floor | 586.67 (row 2) | 488.33 (row 8; 83.2% of Boxer hair) | **609.55** (row 68; **103.9%** of Boxer hair, +3.9%) |
| Chin above floor | 479.57 (row 92) | 414.28 (row 237) | **504.29** (row 455) |
| Belt / buckle row above floor | 332.01 (row 216) | 261.95 (row 708; 78.9% of Boxer belt) | **324.77** (row 1115; **97.8%** of Boxer belt — visually level, 2.2% below) |
| Head height (crown→chin) | 107.10 (hair→chin) | 74.06 | **105.26** (+42% vs shipped Bandit head) |
| Max upper-body alpha span above belt | 219.0 | 256.5 (**1.17×** Boxer) | **345.4** (**1.58×** Boxer) |

Bridge from cutscene pixels to game world units used for targets:

- Boxer cutscene belt→sole = `540→945` ≈ 405 px corresponds to Boxer fight belt height ≈ 332 world px → bridge ≈ `0.82` world units per cutscene px.
- Applying cutscene Bandit ratios to that bridge and Boxer's belt level gives target belt ≈ 330–332 world, chin ≈ 492–500 world,
  bald crown ≈ 604–608 world and crown→chin ≈ 105–115 world.
- Achieved new standing key: belt **324.8** (level within 2.2%), chin **504.3**, bald crown **609.6** (+3.9% above Boxer hair,
  cutscene target +3.4%), head height **105.3** — inside ~1–3% of the cutscene-derived targets on levels, and +42% head size
  increase over shipped fight Bandit. `BANDIT_SCALE` stays `1.32`; the change is carried by the drawings and their registration.

### Occluded landmarks and lower-body derivation choice (recorded)

- **Occluded in cutscene:** Bandit's hips below the desk edge, thighs, knees, shins, boots and soles are hidden behind the desk
  from image row ~565 downward. Inner shoulder seams are partly obscured by his 3/4 jacket overlap.
- **Occluded in fight `guard-low`:** chin bottom sits behind the near guard fist. Frame preflight therefore measures two
  unoccluded skull segments (`ear-to-eye` and `crown-to-eye`) rather than guessing a chin row under the fist.
- **Lower-body choice:** a heavy planted boxing stance derived from approved `base-v1/poses/idle-a.png` (wide bent-knee stance,
  two flat boots, trouser/jacket hem overlap from the approved drawing), scaled so belt sits level with Boxer's belt and
  both soles rest on the shared floor line. All five new keys were constrained to one shared boot footprint and one anchor:
  - Source sole centres: left `x = 410.0–410.5`, right `x = 1340.0–1340.5` in every frame (within 0.5 source px).
  - Sole bottom rows: front sole row `2309`, rear sole row `2257` in every frame → anchor `[875, 2309]` puts front sole on floor
    and rear sole `+14.1` world units in 3/4 perspective (comparable to Boxer's rear-sole offset). World foot positions are
    **identical across all five frames** — zero foot slide in `idle ↔ crouch`, `idle ↔ near-straight` and `idle ↔ belly-hit` starts.
  - `banditBellyShove` root advance (`[5.28, 22.44, 22.44, 22.44, 22.44]` world at `BANDIT_SCALE 1.32`) stays runtime move data,
    not baked into sprite pixels; `banditNearStraight` keeps root planted (no `advance`).

## 2. Selected keys, preflight and appearance checks

All five source PNGs are uncropped RGBA `1752×2336` files with transparent background (alpha = 0 outside character), copied
byte-identical from the selected generator outputs (SHA-256 in `sources.json` and `registration.json`; single connected alpha
component each — no isolated alpha specks):

| Key | Role | SHA-256 (12) | Silhouette / hurt top (world) | `ear-to-eye` (world, tol 8%) | `crown-to-eye` (world, tol 6%) |
| --- | --- | --- | --- | --- | --- |
| `idle` | standing master | `3932fd0ba42d` | 609.82 (band top 609.82) | 52.46 (reference) | 57.30 (reference) |
| `crouch` | deep crouch | `c22759ebb841` | 380.26 | 51.28 | 55.74 |
| `guard-low` | low-guard transition / low shell | `beedb85f4c1b` | 379.44 | 50.41 | 57.17 |
| `near-straight` | one normal contact candidate | `757f95ae8335` | 609.55 | 52.53 | 57.63 |
| `belly-hit` | one whole-body special contact (`Belly Shove`) | `497dc6237984` | 593.50 | 48.85 | 43.71 (`shortened`, pitch foreshortening) |

Preflight command from repository root:

```sh
python3 .claude/skills/character-sprite-animation/scripts/check_frames.py assets/prototypes/gameplay/bandit-proportions-preview/preview.json
```

Result (`preflight.txt`): **exit 0**. `idle` passes exact approved-bytes/registration reuse against the pinned preview master;
all other four pass `ear-to-eye` within 8% and `crown-to-eye` within 6% (`belly-hit` `crown-to-eye` uses one `shortened` entry:
head pitched upward for the belly thrust moves the bald crown silhouette apex backward and shortens its chord to the inner eye,
while rigid `ear-to-eye` passes unexempted; chord projection and points inspected on [segment-landmarks.jpg](boards/segment-landmarks.jpg)).
All four `motionChecks` pass (visible pixels differ in body regions, not support soles). The three untouched approved Bandit
packages (`base-v1`, `normals-v1`, `specials-v1`) also pass `check_frames.py` on their `registration.json` (all exit 0).

Appearance, palette and anatomy review (self-review for preview; not author approval):

- Bald head model, brow/jowls, thick short neck, brown jacket cut (lapels, pockets, sleeve buttons), open light shirt, short chain,
  dark belt/buckle, brown trousers and lace-up boots and cross-hatching match the approved `idle-a` master. Material median samples
  on comparable patches: forehead skin `[206,137,123]` vs master `[204,138,123]` (near-identical); shirt chest `[205,140,128]` vs
  `[195,135,121]` (~5% lightness difference from fold/light placement, no hue jump); jacket remains dusty dark brown.
- **Hands/props:** `idle`, `crouch`, `guard-low`, `near-straight` each have exactly two closed fists; `belly-hit` has exactly two
  open hands with 5 natural digits (splayed fingers + thumb) and the signet ring on the near open hand. Signet ring is present on
  the near/left hand in all five keys.
- **Rejected variants recorded in `sources.json` (`selectionNotes`):**
  - `crouch` v1: shallow crouch drawn at 97% of standing source height → would not duck at matching head scale. Replaced by blockout-guided version.
  - `crouch` v2: **three fists** appeared (model merged blockout fist positions with a second pose reference's hands) → rejected on anatomy check before GIF. Fixed in v3 by using one complete blockout as sole pose source and removing the competing hand-position reference.
  - `belly-hit` v1: head drawn ~29% larger relative to body (`ear-to-eye` 250 source px vs master 193) → rejected on head-to-body scale check before GIF. Replaced by v2 blockout with exact `idle` head oval size (`crown` row 128 vs target 125).
  - `near-straight` v5: signet ring drawn on **both** fists (duplicate prop) → rejected; `near-straight` v4 (one ring on guard hand, clean compact sleeve and fists) selected.

## 3. GIF verification (decoded frames and browser compositor playback)

- All six GIFs use one shared 256-colour palette and `disposal=1` on opaque studio-floor composites labelled `Offline preview, illustrative timing`.
  Preview GIF hold timings are illustration timings only — they do **not** change approved move durations/recovery.
- Decoding each saved GIF with Pillow confirms:
  - Record counts and per-record durations match the exact schedule after merging identical adjacent entries (`durationsMatchSchedule: true` on all six).
  - Decoded RGB frames match source composite RGB frames with mean abs diff `1.36–1.45` (palette quantisation only) and **0.0000** fraction
    of pixels differing by >60 (`gif-verification.json`). Decoded contact sheets were inspected visually (`audit/*-decoded.jpg`).
  - Packaging note: an initial export using `disposal=2` produced ghost/partial-body frames on delta rectangles; this was caught on
    decoded contact-sheet review and fixed by re-exporting with `disposal=1` plus explicit shared palette bytes and an automated pixel-fidelity assertion.
- Browser compositor playback was verified in headless Chromium `159.0.8154.6` via CDP `Page.startScreencast` with `screencastFrameAck`:
  - Positive control approved `handoff/fighters/bandit/base-v1/idle.gif` produced **2** distinct compositor bitmaps.
  - `states-old-vs-new.gif` and `states-old-vs-new-slow.gif` produced **3** distinct compositor bitmaps each (3 unique states per side).
  - `near-straight-preview.gif` and `belly-shove-preview.gif` produced **4** distinct composited bitmaps (4 records whose header captions differ; character sprite drawings = **2** unique per side, confirmed on decoded sheets).

## 4. Combat-contract review against live `scene-lab/src/fight` modules

Reproduce with `node assets/prototypes/gameplay/bandit-proportions-preview/verify-preview.mjs` (imports live `combat-data.ts`,
`moves.ts`, `fighterGeometry`, `fighterSprites`, `fitCamera`, etc. — no game files changed).

### Close standing jab hit and crouch / low-guard duck (measured 4-band hurt envelopes)

Four horizontal band boxes between floor and alpha silhouette top per frame (alpha > 32, `anchor [875,2309]`, `scale 0.272`),
checked against live `moves.jab` active hit `[left 55, bottom 420, right 273, top 493]`:

| Bandit pose | Measured hurt top (world) | Overlaps Boxer standing jab `420..493`? | Headroom under 420 (world) | Shipped baseline headroom |
| --- | --- | --- | --- | --- |
| New standing `idle` | 609.82 | **Yes — hit lands** | n/a (standingTop 609.8 > 420 → `boxerBodyJabCalibration` stays **false**) | shipped top 489.59 (> 420) |
| New `crouch` | 380.26 | **No — clean duck** | **39.74** | 79.44 (`340.56` top) |
| New `guard-low` | 379.44 | **No — clean duck** | **40.56** | 72.58 (`347.42` top) |

Duck headroom is smaller than shipped (~40 vs ~79 world units) but remains a solid positive ~40 world-unit margin below 420.

### HUD clearance and floor anchoring on real camera/draw transform

Using real `fightCameraFraming`, `fitCamera`, `fighterSprites` with a preview manifest containing our frames at
`manifestScale = 0.272/1.32` and `BANDIT_SCALE = 1.32` (`draw.frame.scale` verified `0.272`), and `drawSpriteDraw`'s exact transform:

- Both facings (`boxer` p1 vs `bandit` p2 and `bandit` p1 vs `boxer` p2), all three states (`standing`, `crouch`, `guard-low`) pass:
  - Crown screen y `>= 170` logical HUD inset (standing crown at logical `199.02` ≈ **169.8 CSS px** at `1366×768`, well below the
    HUD band bottom at ~125 CSS px; crouch / low-guard crowns at ~**392–393 CSS px**).
  - Front sole on shared floor anchor at logical `~891.65` (≈ **760.9 CSS px** at `1366×768`), inside arena height (`900` logical / `768` CSS) and constant across standing, crouch and low guard.

### Whole-body special `belly-hit` (Belly Shove): approved hit box and advance preserved

- Keep approved `banditBellyShove` active `hit` (`[left 66, bottom 245.52, right 174.24, top 322.08]`) and `advance`
  (`[5.28, 22.44, 22.44, 22.44, 22.44]`) **unchanged**. Opponent hit/whiff connect windows are therefore **100% identical**
  for all standing and crouching targets (Boxer, Bandit, Grandma, Angelika).
- On the new `belly-hit` drawing, **88.4%** of pixels inside that hit box are opaque body/belly/belt pixels (`boards/combat-contract-overlay.jpg`
  panel E): the forward shirted belly/belt front sits at `dx ≈ +148..+167` world units inside the approved box's `66..174.24` horizontal span.

### Normal contact `near-straight` — OPEN decision before integration

`banditNearStraight` is specified in `fighters.ts` as the standing **near-hand** light straight with **planted root** (no `advance`),
and `bandit-near-straight.test.ts` explicitly asserts `"the active zone follows the visible near sleeve and contact point in the mid band"`
plus planted root during active window.

On selected preview key `near-straight` (`frames/near-straight.png`), measured visible punching skin fist bbox is source
`[1330, 724, 1578, 960]` → world `[left 123.76, bottom 366.93, right 191.22, top 431.12]` relative to shared root anchor:

1. **Hand identity issue:** this key extends the viewer-right sleeve while holding the ring hand in left guard — the reverse of
   approved `near-straight` (`banditNearStraight`, near-hand straight where the left-side ring sleeve crosses chest and ring sits
   on extended fist). So this contact key is a geometry candidate, **not yet an approved identity match** for `banditNearStraight`.
2. **Reach/band coupling with raised shoulders:** with the higher/wider torso, fist sits around `x 123.8..191.2`, `y 366.9..431.1`
   vs approved `hit` `[left 39.6, bottom 323.4, right 142.56, top 389.4]`. At legal standing separation (`BODY_GAP = 140` minimum root distance),
   measured live connect windows (`dx` = target root offset from attacker root, `140..420` swept at 2 px step) on this branch after merging `origin/main` (which includes #1171 Angelika hurt-envelope updates):

   | Target pose | Approved `hit` legal `dx` window | Fist-fitted `hit` `[115.8, 358.9, 199.2, 439.1]` (N1) |
| --- | --- | --- |
| `boxer` standing | `140..206` | `140..264` (+58) |
| `boxer` crouch | none (`null`) | **none — lost** |
| `bandit` standing | `140..268` | `140..324` (+56) |
| `bandit` crouch | `140..252` | **none — lost** |
| `grandma` standing | `140..274` | `140..324` (+50) |
| `grandma` crouch | `140..260` | `140..316` (+56) |
| `angelika` standing | `140..306` | `140..362` (+56) |
| `angelika` crouch | `140..258` | `140..314` (+56) |

   Options for review before integration:
   - **N1:** accept fitted hit on a revised key and re-derive `banditNearStraight` CPU spacing, legal ranges and affected #1131 bounds.
   - **N2 (recommended to preserve approved spacing strictly):** keep approved `hit` box unchanged and generate a replacement
     `near-straight` **near-hand** key (left ring-arm crossing chest from left shoulder, matching approved choreography) with compact
     extension whose fist lands inside the canvas-equivalent approved zone (`canvas x ≈ 1021..1400`, `rows ≈ 877..1120` at shared
     `scale 0.272` and `anchor [875, 2309]`, i.e. world `dx +39.6..+142.6`, `y 323.4..389.4`). Approved `hit` box is shown in green in
     [combat-contract-overlay.jpg](boards/combat-contract-overlay.jpg) panel D for direct visual comparison.

## 5. What remains after first-preview review (next stage, not done here)

Questions for reviewer/author on this first preview:

1. Approve (or request adjustment to) the standing / deep-crouch / low-guard proportions and the derived lower-body stance?
   Known residual differences vs cutscene: outer upper-body span is `1.58×` Boxer vs cutscene outer elbow span ~`2.2×` (partly tighter
   guard elbows vs face-off elbow flare; if author wants wider elbow spread on idle, revise idle before propagating); duck headroom
   reduced from ~79 to ~40 world units (still comfortably below 420).
2. Choose `near-straight` direction (N1 re-derived reach vs N2 compact near-hand revision with unchanged approved hit box — N2 also
   fixes the near-hand identity mismatch).
3. After geometry approval: expand frame set (second idle cel, 4 walk cels, high guard, hurt/fall/down and all affected normal/special
   keys using approved timings and prop grips from `normals-v1`/`specials-v1`), run `check_frames.py` preflight, then integrate exact
   selected drawings into lossless runtime WebP + `manifest.json` + `BANDIT_POSE_REGISTRATION` and measured hurt/hit boxes, and only then
   run full integration acceptance: `npm run check`, model and CPU policy suites, #1131 finale suites
   (`tests/bandit-finale.test.ts` and browser specs `bandit-finale-family-1.spec.ts`, `bandit-finale-family-2.spec.ts`,
   `bandit-finale-practice.spec.ts`, `bandit-finale-restore.spec.ts`, `bandit-finale-story.spec.ts`, `bandit-finale-versus.spec.ts`),
   and real Playwright game Canvas captures at `1366×768` with normal camera and HUD in both facings in Versus and the real Story
   manager's office (standing, walk, guard/crouch, hurt, one ordinary contact, one whole-body special, close jab hit, out-of-range whiff,
   named CPU legal use), followed by an independent visual pass for the exact head SHA before merge.

## Baseline checks run in this worktree

- `check_frames.py` on new `preview.json`: PASS. `check_frames.py` on untouched `base-v1`, `normals-v1`, `specials-v1` registrations: all PASS.
- `node assets/prototypes/gameplay/bandit-proportions-preview/verify-preview.mjs`: PASS (re-run after merging `origin/main` `7460a6bf`).
- `npm run typecheck` (in `scene-lab/`): PASS (includes `fighter-handoffs.ts`).
- Targeted model unit tests (`boxer-standing-jab-calibration.test.ts`, `bandit-fighter.test.ts`, `bandit-finale.test.ts`,
  `bandit-belly-shove.test.ts`, `bandit-near-straight.test.ts`): **73 passed, 0 failed**.
