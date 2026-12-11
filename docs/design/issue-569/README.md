# Issue #569 — Officer whistle, shepherd sprites and sound

Integration of the approved dog-summon presentation on top of the combat model
delivered by #568. The model owns the call, run, snap, hold and leave clocks;
this change connects the pinned art, the one whistle, the command, the HUD, the
CPU and the animation viewer to it. No approved drawing was redrawn.

## Pinned source

- Approved art, registration and reference videos:
  `handoff/precinct-graphics/dog-summon`, revision
  `c453c0cd1a5d3c37375b396374261a5aa0c16290`.
- `SHA256SUMS` is verified byte-for-byte by the export; the pinned
  `registration.json` drives the call timing, the muzzle points, the run phase
  table and the tug sequence.
- Export: `assets/prototypes/gameplay/dog-summon-integration/export_runtime.py`
  (lossless, pixel-exact WebP) and `runtime-assets.json`.

| Runtime set | Cels | Registration | Source |
| --- | --- | --- | --- |
| `officer` 14–15 (`turn`, `whistle`) | 2 | 452×590, anchor (226,570), scale 1.07 | `officer/turn.png`, `officer/whistle.png` |
| `dog` 0–16 | 17 (10 B-sprint, landing, lunge, 5 tug grips) | 542×375, anchor (270,335), scale 1.189 | `dog/run/b-01…10`, `dog/landing`, `dog/lunge`, `dog/tug/grip-*` |

The shepherd has exactly one scale for the whole move, the registered 1.189;
the export asserts the standing withers against the Boxer's 180 cm reference
(61.4 cm measured on the tug pose, within the pose tolerance of the approved
64 cm lineup). The run phase starts (`0, 35, 60, 110, 137, 160, 185, 211, 241,
275` ms, 310 ms cycle) and the tug table (20 ms frames, angles `0, -6, -12, -6,
0, 7, 3, 0`) live in `fight/dog-animation.ts`.

## Presentation

- The Officer draws the registered `turn` (100 ms), `whistle` (160 ms) and
  `turn` (80 ms) cels on the unfrozen fight clock; both feet stay on the shared
  anchor. A passive reaction keeps the ordinary idle fallback.
- The sprint follows the registered phase table. On a guard the `lunge` leads
  the 160 ms snap, `landing` closes it and the dog runs past; on a bite
  `landing` plants the paws, then the five tug grips play the registered
  head-angle sequence. The bite keeps the victim's ordinary hit pose and the
  brief flash (the Officer, which has no hit art, keeps its ordinary pose and
  the same flash).
- The registered `lungeMouth`/`tugMouth` are aligned to the approved Boxer
  fallback grip (`boxer-6`, shin at +101 px, 133 px up); a victim without that
  art uses the same proportions of its current drawing. The run-through is
  drawn behind the fighters, the tug in front of the victim. A dog shadow stays
  on the ground.

## Command, HUD and guide

- Production grant: `walk + shot + dogSummon`. The chord is **up + heavy** on
  keyboard (`W + K`), gamepad and the touch chord; up is inert for the Officer,
  so the chord never fights the crouch and guard grants from #599. The touch
  panel also owns a direct «СОБАКА» button. The guide gains a «Собака» group, the row and its
  preview; the versus guide filters the row by the seat's grant.
- The HUD shows the remaining calls beside the magazine (`СОБАКА 1` → `0`, an
  empty-call style), in the solo and versus hosts.
- The Officer CPU calls the shepherd against a grounded, neither-down nor
  invulnerable opponent through the shared gate; a spent call refuses. The
  training dummy keeps its authored shot drill and never spends the call on the
  trainee, so shot lessons stay deterministic; the human Officer seat can always
  call in practice.

## Sound

One short, sharp synthesized human whistle at the fingers-to-lips `whistle`
event (two high sine tones plus a breathy attack, `src/audio/synth.ts`). It
follows the shared fight sound setting, plays once per call, and a pause,
resume, restored moment or interrupted call emits no second event — the dog
still comes with the sound off.

## Animation viewer

The Officer gains the `dogSummon` scene with all three outcomes (hit, block,
whiff). Each scene stages the real call through the session and the outcome
through the real model: an idle target for the bite, a held guard for the snap,
and an invulnerable target for the clear/run-past. The guide preview uses the
same scene at the solo pace.

## Verification and evidence

- `docs/COMBAT_CONTRACTS.md` — grant, presentation, sound and viewer contract;
  rules identity version 30.
- Unit: `scene-lab/tests/dog-presentation.test.ts` (run/tug tables, one scale,
  call boundaries, mouth-to-grip alignment, chord, CPU and the whistle voice);
  updated `dog-summon`, `fighters`, `abilities`, `officer-*`, `sprite-sets`,
  `fight-shell`, `versus-shell` and `worker-walk` tests.
- Browser: `scene-lab/tests/dog-summon.spec.ts` — sound on/off, one whistle,
  the spent HUD row, the hit outcome, the guide row and the direct touch button.
- Evidence in this folder:
  - `dog-summon-unblocked.mp4` — a short fight clip of the normal input call,
    the audible whistle and the unblocked bite (the audio track is the exact
    `whistleVoice` rendered offline at the visible fingers-to-lips frame, since
    headless Chrome cannot capture tab output).
  - `compare-gesture.png` — pinned `turn`/`whistle` vs the Canvas cels.
  - `compare-size.png` — the pinned height lineup vs the Canvas pair at the one
    scale.
  - `compare-grip.png` — the pinned hit fallback vs the Canvas grip.
  - `block-snap.png`, `whiff-jump.png` — the guard and cleared outcomes with the
    versus human seats; `canvas-hold.png` — the bite.
  - `hud-call.png` — the call row before and after; `guide-dog.png` — the guide
    group and row; `sound-off.png` — the bite with the sound switched off.
  - `viewer-{hit,block,whiff}.png` — the three viewer scenes.

## Assumptions

- The pinned 1.189 size multiplier is used as the runtime scale; the measured
  standing withers is 61.4 cm against the 180 cm Boxer reference (the approved
  lineup is 64 cm), within the 4–5% pose tolerance of the action cels.
- The chord is `up + heavy` (up is inert for the Officer): it reuses the shared four buttons and therefore
  reaches keyboard, gamepad and touch without a new button profile; the direct
  touch button is the panel's own macro, like the Officer's shot button.
- The versus HUD keeps the established hidden name-row spans (the ammo row
  follows the same rule); the call is visible in the solo/practice HUD and the
  versus guide, matching the shot's established contract.
- The training CPU dummy does not call the shepherd: its drill stays the shot,
  and the human Officer call is unaffected.
