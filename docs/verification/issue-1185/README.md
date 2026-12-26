# Angelika heavy whip · Overhead Crack («Хлопок сверху», #1185)

## Summary

Integrates Angelika's approved **Overhead Crack** as her neutral standing Heavy Hand from the pinned
`handoff/fighters/angelika/whip-v1` package (branch `feature/angelika-whip-v1-handoff`, commit
`080badcaa6caa463d7c6927c63aac35d1eea69b3`, staged against `9aacf2122a4fcd667e7bdc9c0139f4562f6b6061`;
all 22 package entries verified against `SHA256SUMS`). The branch brings the pinned handoff folder in
unchanged, adds the four-cel `angelikaOverheadCrack` clip, the reusable whip path representation and
renderer, the authored upper-line tip contact, the neutral-Heavy route takeover and the named
`angelika` CPU policy entry.

Approved source art, anchors and scales are untouched; exported runtime WebP files are lossless
pixel-exact copies certified in `assets/prototypes/gameplay/angelika-overhead-crack-v1/export_runtime.py`,
and the reused slot `0` is byte-identical to the base `angelika-0.webp`.

## Move contract and timing

- **Input**: the plain neutral grounded standing **Heavy** press (`meleeRoute`
  `{ stance: 'standing', entry: 'standalone', transition: 'hold' }`, in `GROUND_ONLY_ATTACKS` and the
  human `act` ground-only guard). This **takes over the neutral standing Heavy mapping** previously
  served by `angelikaShoulderBump` (#1095).
- **Preserved routes**: Down + Heavy → `angelikaCrouchElbow`, standing Light alternation
  `angelikaNearPalm` ↔ `angelikaFarBackhand`, Back → Forward + Heavy → `angelikaStartAgain`, and the
  Lead/Rear Kick routes. Heavy never moves the shared light-hand selector.

| Catalog cel | Phase | Duration (s) | Pose (slot) | Drawing | Active hit |
| --- | --- | --- | --- | --- | --- |
| 0 | `windup` | `0.18` | `1` | `a-load` (raise + lead-foot plant) | `[]` |
| 1 | `windup` | `0.09` | `1` | `a-load` (whip behind the back) | `[]` |
| 2 | `windup` | `0.06` | `2` | `a-strike` (arm leads, tip lags) | `[]` |
| 3 | `active` | `0.09` | `2` | `a-strike` (crack at head height) | authored tip zone (1 box) |
| 4 | `settle` | `0.09` | `2` | `a-strike` (lash sags) | `[]` |
| 5 | `recovery` | `0.10` | `3` | `b-load` (gathers the whip) | `[]` |
| 6 | `recovery` | `0.40` | `0` | `idle-a` stance | `[]` |

- **Windows**: `windup = 0.33 s`, `active = 0.09 s` (`[0.33, 0.42]`), `recovery = 0.59 s`, total
  `1.01 s`, following the approved preview rhythm. `strikeAt >= 0` only inside the active cel.
- **Strike tuning**: `damage = 14`, `level = 'mid'` (either guard blocks), `push = 36`,
  `hitstun = 0.42`, `stop = [0.055, 0.085]`, `reaction = 'heavy'`, `lift = 0` — the same heavy-hand
  values the replaced route carried. No `advance`: the root never travels, the rear support stays
  planted and only the drawn lead foot reaches farther forward.
- **Combo budget**: `chain` stays `0`, no recipe names the move and no cancel link starts before the
  natural deadline.

## Reusable whip path and renderer

`scene-lab/src/fight/angelika-whip.ts` (pure core) keeps the handoff's `whip-paths.json` verbatim and
converts it once into calibrated world units around the registered handle anchor:

- **Handle anchor** — the registered `grip` of the drawn cel, mapped through `ANGELIKA_X_SCALE` and the
  `#1171` standing segment curve.
- **Relative path** — `lashRelativeToGrip`, converted with the package's match-camera scale
  (`0.505` preview px per world unit). Every authored lash polyline measures exactly `195` preview px
  (`386.14` wu) and starts exactly at the handle end (`11` preview px along `handleAxis`).
- **Facing transform** — the renderer mirrors the whole path horizontally around the handle anchor
  from the fighter's facing; the module itself stays forward/up.
- **Tip cue** — only the authored crack step carries it.

`FightRenderer.angelikaWhip` draws the handle, the lash and the tip cue in world space over the
registered drawing; the simulation owns the contact geometry and timing.

## Authored contact geometry

The active zone is the last quarter of the crack step's lash arc plus a `12` wu pad, mapped back
through the inverse runtime calibration into raw ledger units
(`{ left: 263.0, bottom: 263.3, right: 326.1, top: 301.9 }` raw → `{ left: 450.4, bottom: 480.9,
right: 558.5, top: 547.0 }` calibrated). It meets Boxer's standing upper band (`450..570`) for
center-to-center gaps of roughly `387..623` wu and passes over a crouching target (crouch envelope
tops out at `265`).

## Counterplay evidence (model, real `FightSession` / `PvPRound` fixed steps)

- **Single result**: one contact per execution inside the active window, `-14`, target grounded, root
  unchanged.
- **Legal block**: a standing guard blocks once, HP unchanged, guard meter pays.
- **Whiff**: `640` px is one pixel beyond the authored band → zero contacts, exactly one `miss`,
  nobody displaced.
- **Punishable recovery**: after a blocked crack the defender is free at `~0.475 s` of her `1.01 s`
  action and a `rearKick` started then lands.
- **Preserved routes**: crouching elbow, both light hands and the special chord unchanged.

## Named `angelika` CPU policy

`angelikaOverheadCrack` joins `ANGELIKA_ATTACKS`, `ANGELIKA_STANDING_ATTACKS` and
`ANGELIKA_POLICY_PATHS`, charges the shared heavy reuse pause (`isHeavyCommitment`) and is offered
from the standing pool on a **visible upper-line opening** — a grounded standing target whose guard is
not raised (`upperLineClosed()`) — at a spacing the authored tip region reaches
(`angelikaMinReach` `387.4` … `angelikaReach` `621.5` wu). Ordinary walk-in behaviour, difficulty
pacing and decision cooldowns are unchanged, so round-start openers stay varied.

Model evidence on both difficulties and both seats (`tests/angelika-overhead-crack.test.ts`):

- **Installed route**: `policyPaths('angelika', seat)` names the crack, `policyAbilities` includes it,
  `seatCanScore` stays true and `policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths)`
  returns no finding.
- **Deterministic legal start**: on a standing, unguarded target in a visible recovery at `500` wu the
  production policy chooses and starts the crack and it reaches its legal contact; outside every reach
  (`760` wu) the policy still measures its walk-in.
- **Sustained exchanges**: against a guarding target at reachable spacing the policy never spends the
  heavy into a raised guard and keeps working with its other kit; on two repeated openings it starts
  the crack again, each execution resolves exactly once, the defender is free at `0.467 s` of the
  `1.01 s` action and acts inside that recovery; a `2.5 s` idle window after each exchange starts no
  second crack (heavy reuse pause).

Browser evidence at the real entry points (`tests/angelika-overhead-crack.spec.ts`, desktop, real
keyboard, no injected positions or actions):

- **Public Versus Against CPU** (Street): the named CPU starts the crack on the offered opening and
  lands one heavy contact.
- **Active Free Practice CPU** (`practice.html`, dummy `angelika`, mode `cpu`): the dummy starts the
  crack after real backward jumps reopen the spacing its start distance (`~230` wu) does not offer,
  and lands one heavy contact.
- **Real Story `service` at `dressing-room`** on Warmup and Street: the named CPU starts the crack and
  lands one heavy contact (`10` on Warmup through `difficulties.warmup.damageScale`, `14` on Street).

## Assumption recorded for the owner

The issue asks the whip to *take over the neutral standing Heavy Hand mapping*. `angelikaShoulderBump`
therefore loses its human input route and its versus-guide row, but it stays a granted catalog action
(art, ledger, tests, CPU and DEV surfaces untouched) because the issue does not ask to retire the
approved move. If the owner wants it retired instead, dropping it from `ANGELIKA.grants` is the
one-line follow-up.

## Verification

- `scene-lab`: `npm run check` (typecheck, lint, 3331 unit tests, build) — green on the merged tree
  (`origin/main` `9f27331b`, Angelika special · Back to Your Mark #1178/#1181); the branch keeps both
  new Angelika attacks and pins `RULES_IDENTITY_VERSION` 172 for the combined rules change.
- `scene-lab`: `npx playwright test tests/angelika-overhead-crack.spec.ts` — 4 passed (desktop).
- `scene-lab`: `npx playwright test tests/angelika-shoulder-bump.spec.ts` — 7 passed, 7 skipped
  (desktop + mobile): the neutral Heavy route's remapped key, API-emulated pad, touch panel, Retry
  relaunch, stand move list and English HUD now witness the Overhead Crack at its authored spacing,
  while the shoulder bump keeps its mirrored-seat staging and Animation Viewer scenes.
- Screenshots in this folder: DEV stand windup and crack at `1366x768`, the crack frame at
  `320x568`, `390x844`, `844x390`, `768x1024`, `1366x768` and `1920x1080`, public two-human Versus
  for the P1 facing-right crack, the P2 standing-guard block and the P2 facing-left crack, the
  named-CPU starts in public Versus CPU, active Free Practice CPU and Story `service` on Warmup and
  Street, and the English HUD contact plus the `360x800` touch tap.
