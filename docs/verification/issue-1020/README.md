# Release Grandma in Story, Versus and Free Practice (#1020)

Grandma (Бабка) is promoted from `staged` to `released` under the single shared
registry identity `grandma` in `scene-lab/src/fight/fighters.ts`. The public
`queue` Story chapter now stages that identity in the authored `mfc-queue` arena
(`next: 'bandit'`, no `temporary` flag) and public Versus and Free Practice offer
the same descriptor through the existing publication resolvers. DEV routes
(stand lineup, Animation Viewer, Camera, Lighting and Get-up labs) keep resolving
the same `grandma` descriptor. `publication` and `roster` are presentation-only,
so `RULES_IDENTITY_VERSION` stays `151` and `ruleBearingFighterData` does not change.

## Prerequisites and pinned sources

- Staged base issue #1021 — shipped by [PR #1022](https://github.com/gorecode/mu-boxer-2/pull/1022),
  merge commit `85d7796be257f9a4d71021360c6cb7fb28d7bf04`.
- Named-policy and complete attack kit issue #1026 — shipped by PR #1078,
  merge commit `f43ed04e426939378e9a2a85f672940db4fa0711`.
- Offense prerequisite issues #1027–#1037 (pinned attack package
  `handoff/fighters/grandma/attacks-v1` at `bc6fa9cd40412de6399416dc78620cad6d9c4939`):
  #1027 / `0fb26775c4de90ec93d5a45058e9bf234808e53e` (PR #1039),
  #1028 / `325006fed70a063e197c4324f518d75d3efa184d` (PR #1038),
  #1029 / `6992af5f8e24aeb27fc0747ce106b7e3df786f94` (PR #1040),
  #1030 / `b2bfb8a87f6dd0a183e85a51f3f234e543f36141` (PR #1041),
  #1031 / `27578964fd61f296131a8354865f0d7afc6d6f6b` (PR #1045),
  #1032 / `2920d4afd39b53de021f98ea74219fdab518f168` (PR #1047),
  #1033 / `5e0a6160e5afd7041882bcd6730fbe9a451d0189` (PR #1049),
  #1034 / `d106981722f5f7f091f4700fbe1e29d6380d5f68` (PR #1062),
  #1035 / `554b29d3616a3231484a5e94771f94b42f935318` (PR #1067),
  #1036 / `6e667699707ff3f2b0a8be02df8d5a0856bcc63b` (PR #1068),
  #1037 / `39c43ef4d6617b9a5c12c039ab9f977273167604` (PR #1077).
- Approved base art: `handoff/fighters/grandma/base-v1` pinned at
  `293eca0656f9644bb8298990d439b2dc4effdb6e`; manifest `handoff/fighters/grandma/manifest.json`
  (`storyChapter: "queue"`, `promotionIssue: 1020`).
- Main inspected for this promotion: `b095e89a35c4c592c93c3ccc53bce5cfc62ddca7`.

## Fixes required by the public encounter

1. **Ticket No. 111 sprite in scoped lineups.** `ABILITY_EFFECT_SETS` now maps
   `grandmaTicket` to `ticketProjectile`. Before this promotion, Story and scoped
   Versus hosts (`artScope: 'lineup'`) did not load `vfx/ticket.webp`, and the
   first live Ticket No. 111 flight threw a `drawImage` `TypeError` inside the
   Story host (reproduced on `game.html` before the fix). The barrier cue itself
   draws with Canvas shapes and needs no extra sprite set.
   `tests/fight-art-scope.test.ts` pins the category for either seat and keeps it
   out of non-Grandma lineups.
2. **Seven-card Versus dock on wide desktops (`min-width: 1320px`).** All rules
   below `1320px` stay byte-identical to `main`. Above `1320px` the dock uses
   `--section-label: 138px`, `1.75fr 1fr` roster/player columns, `8px 12px` dock
   padding, `clamp(8px, .7vw, 12px)` gaps, a `738px` roster strip and
   `clamp(11px, .9vw, 12.5px)` card names. Measured on the built bundle:
   - Before (`b095e89a`): 6 cards, strip `650/650` scroll/client width at 1366 and
     1920, `P1 · ГОТОВ` / `CPU · ГОТОВ` untruncated.
   - After: 7 cards (`boxer`, `worker`, `officer`, `animator`, `slider`, `grandma`,
     `angelika`), strip `737/737` at 1366 and `738/738` at 1920 (no overflow and no
     strip navigation buttons), every card inside the strip, every localized name
     on one line in RU and EN, every ready/cancel/seat button untruncated
     (`P1 · ГОТОВ` / `P1 · READY`, `ОТМЕНА` / `CANCEL`), title inside its column and
     clear of the cards, no horizontal page overflow. Below `1320px` the strip
     keeps its existing horizontal scroll and reveal contracts.
3. **One remaining temporary Story encounter.** Only the Bandit chapter keeps
   `story-dummy` (`temporary: true`). Temporary-label, art-error and Story mannequin
   fall specs now exercise the `bandit` chapter (`mfc-manager-office`), and Bandit's
   picker check verifies its own chapter placeholder while Queue is released.

## Acceptance coverage

- **Public Story normal and skip entry, named CPU across exchanges, loss retry and
  win progression**: `tests/grandma-release.spec.ts` (normal cutscene end without
  skip, multi-start/varied named CPU kit across multiple contacts, real loss →
  Retry on a new token with full HP → real keyboard win capturing hurt/airborne
  falling/grounded cels → Continue to `bandit` cutscene and saved checkpoint
  `"stage":"bandit"`), `tests/queue-arena.spec.ts` (natural cutscene end and skip
  on `mfc-queue` with named CPU contact and real win to `bandit`), plus `tests/game-page.spec.ts`
  (full campaign run) and `tests/gamepad-route.spec.ts` (pad-only full route including
  Grandma with pad-only input) and `tests/game-campaign-continue.spec.ts` (saved
  checkpoint `queue` resumes into the real Grandma fight and advances to Bandit).
- **MVP counterplay on Warmup and Street**: in the real `game.html` Queue chapter
  after a real skip entry, Ticket No. 111 is cast by the production `grandma` CPU
  and flown (`data-tickets > 0`); one run blocks it with `KeyL` (guard impact, HP
  stays 200) and one avoids it by crouching (`KeyS`, ticket passes, HP stays 200),
  then the Boxer answers with a standing rear kick (`KeyM`) initiated inside her
  unguardable action recovery during the special response window and lands damage
  on Grandma. Verified in both unit fixed-step form (`tests/grandma-release.test.ts`)
  and production browser form on `warmup` and `street` (`tests/grandma-release.spec.ts`,
  four browser cases).
- **PvP P1 and P2 and Versus against CPU (player and CPU selections)**:
  `tests/grandma-release.spec.ts` launches real matches for P1 Grandma vs P2 Boxer,
  P1 human Grandma vs AI Boxer, P1 Boxer vs P2 human Grandma and P1 Boxer vs AI
  Grandma through the public select and arena step; P1 and P2 keyboard Light start
  `grandmaNearPalm`, CPU Grandma starts her named policy kit; screenshots show the
  right-facing kit on P1 and the mirrored kit facing left on P2.
- **Free Practice both roles**: trainee and dummy pickers list the 7 released
  fighters; Grandma runs in both roles with `90 / 90` HP, `KeyJ` starts
  `grandmaNearPalm`, the `cpu` dummy recipe runs the named policy (neutral AI note
  hidden), and switching to Boxer trainee leaves Grandma as partner. Fixed-step
  recipes (`idle` trainee, `cpu` and `guard` dummies) are covered in
  `tests/free-practice.test.ts`.
- **DEV stand, direct viewer, Camera, Lighting and Get-up labs**:
  `tests/grandma-fighter.spec.ts` re-verified on the released declaration.
- **Replay and saved-practice restoration**:
  - Replay: `tests/grandma-release.spec.ts` builds a real `FightReplayRecorder`
    recording of Boxer vs AI Grandma, imports it on `replay.html`, verifies
    `data-state="match"` (`СОВПАЛО`), `data-fighter="grandma"`, `БАБКА` HUD and
    `90 / 90` HP while the runner advances; `tests/grandma-release.test.ts` checks
    `parseFightReplay`/`checkFightReplay` determinism and `match.p2 === 'grandma'`.
  - Saved-practice moment: `tests/grandma-release.spec.ts` exports a live training
    moment with Grandma's CPU dummy through `#training-export` and re-imports it
    through `#training-import` after changing the dummy mode, verifying `cpu`
    recipe and `grandma` identity / `БАБКА` HUD / `90 / 90` HP are restored; unit
    test checks `restoreTrainingSnapshot` continues the exact policy trace.

## Local checks

Sparse worktree prepared with `worker_checkout.py prepare` from verified
`origin/main` (`b095e89a...`); scoped receipt recorded before `npm ci`.
Additional scoped inputs added per `worktrees.md` and `.github/workflows/pages.yml`:
- `scene-lab/public/audio` sparse cone add (non-LFS `slider-jab-tap.wav`, `slider-jab-coda.wav`, ~26 KiB);
- `docs/design/issue-830/palette-samples.json` cone add (`+0` allocated delta);
- `worker_checkout.py hydrate` of the nine LFS reference PNGs from `pages.yml`
  (`walk-keypose-preview/frames/{0..3}.png`, `worker-dirt-projectile-previews/frames/{a-flick-0,a-flick-1,a-flick-2,dirt-clod}.png`,
  `worker-move-previews/frames/shove-contact.png`): `+1,581,056` allocated bytes delta, 9 objects verified.
All LFS stores preserved; `lfs_gate.py preflight` passed.

Commands run from `scene-lab/` on private ports (`PREVIEW_PORT` / `DEV_PORT`):
- `npm run check` — typecheck + `fighter-handoffs.ts`, eslint, **2951 unit tests passed**,
  production build (`dist/`).
- Targeted Playwright runs across `tests/grandma-release.spec.ts`, `tests/grandma-fighter.spec.ts`,
  `tests/queue-arena.spec.ts`, `tests/story-temporary-fights.spec.ts`,
  `tests/story-dummy-fall.spec.ts`, `tests/story-dummy.spec.ts`, `tests/bandit-fighter.spec.ts`,
  `tests/angelika-fighter.spec.ts`, `tests/angelika-release.spec.ts`, `tests/animator-fighter.spec.ts`,
  `tests/slider-fighter.spec.ts`, `tests/game-campaign-continue.spec.ts`, `tests/game-page.spec.ts`,
  `tests/gamepad-route.spec.ts`, `tests/practice.spec.ts`, `tests/versus-select.spec.ts`,
  `tests/versus-strip-nav.spec.ts`, `tests/versus-stacked-layout.spec.ts`,
  `tests/versus-roster.spec.ts`, `tests/versus-cpu-pick-arrows.spec.ts`,
  `tests/versus-roster-reveal.spec.ts` — all selected tests passed (CI-equivalent specs
  and projects; non-desktop skips are declared by the specs themselves).
- `npm run package:pages` and `npm run release:smoke` — release package staged and
  smoke passed (game route and all 8 DEV entries, no 4xx, no pageerrors, archive absent).

Merge SHA and evidence from the deployed Pages revision are recorded after merge
in the PR's `factory-publication:v1` publication handoff.

## Screenshots (all reviewed by eye)

Versus select before (`b095e89a`, 6 cards) and after (7 cards), full viewport, same
state (CPU mode, P1 joined):

| Before | After | Viewport / locale |
| --- | --- | --- |
| `versus-select-320x568-ru-before.png` | `versus-select-320x568-ru-after.png` | 320×568, RU |
| `versus-select-390x844-en-before.png` | `versus-select-390x844-en-after.png` | 390×844, EN |
| `versus-select-844x390-ru-before.png` | `versus-select-844x390-ru-after.png` | 844×390, RU |
| `versus-select-768x1024-ru-before.png` | `versus-select-768x1024-ru-after.png` | 768×1024, RU |
| `versus-select-1366x768-ru-before.png` | `versus-select-1366x768-ru-after.png` | 1366×768, RU |
| `versus-select-1366x768-en-before.png` | `versus-select-1366x768-en-after.png` | 1366×768, EN |
| `versus-select-1920x1080-ru-before.png` | `versus-select-1920x1080-ru-after.png` | 1920×1080, RU |

Other saved evidence (1366×768, RU unless named):

| File | State |
| --- | --- |
| `release-story-queue-cutscene-1366x768-ru.png` | Public `queue` cutscene loaded on normal entry |
| `release-story-queue-start-1366x768-ru.png` | Real Queue fight in `mfc-queue`, HUD `БАБКА` 90/90, no temporary label |
| `release-story-queue-loss-1366x768-ru.png` | Real loss result with Retry (`#restart`) visible and Continue hidden |
| `release-story-queue-retry-1366x768-ru.png` | Retried Queue fight on fresh token, `Бабка` / `grandma` identity |
| `release-story-queue-hurt-1366x768-ru.png` | Grandma hurt pose during the real fight |
| `release-story-queue-fall-1366x768-ru.png` | KO airborne fall cel |
| `release-story-queue-grounded-1366x768-ru.png` | KO grounded cel |
| `release-story-queue-win-1366x768-ru.png` | Story win card (`ВОПРОС РЕШЁН.`) with Continue |
| `release-story-queue-next-bandit-1366x768-ru.png` | Continue advances to the `bandit` chapter cutscene |
| `grandma-story-queue-mfc-queue-1366x768-ru.png` | Arena shell shot from `grandma-fighter.spec.ts` on `mfc-queue` |
| `release-story-queue-ticket-flight-{warmup,street}-{block,crouch-avoid}-1366x768-ru.png` | Flying Ticket No. 111 between Grandma and Boxer on both difficulties |
| `release-story-queue-answer-{warmup,street}-{block,crouch-avoid}-1366x768-ru.png` | Boxer's answer landing on Grandma in the opening (Grandma HP 69/90) |
| `release-versus-select-grandma-1366x768-ru.png` | Public Versus select with Grandma card cursor |
| `release-versus-grandma-p1-facing-right-1366x768-ru.png` | P1 human Grandma facing right, `grandmaNearPalm` (`БЛИЖНЯЯ ЛАДОНЬ`) |
| `release-versus-grandma-p2-facing-left-1366x768-ru.png` | P2 human Grandma mirrored facing left, `grandmaNearPalm` |
| `release-versus-grandma-cpu-p1-facing-right-1366x768-ru.png` | Versus vs CPU with human Grandma picked on P1 |
| `release-versus-grandma-cpu-p2-facing-left-1366x768-ru.png` | Versus vs CPU with named CPU Grandma picked on P2 |
| `release-free-practice-grandma-both-1366x768-ru.png` | Free Practice setup with `БАБКА` selected in both trainee and dummy roles |
| `release-free-practice-grandma-cpu-1366x768-ru.png` | Free Practice Grandma partner running its CPU recipe |
| `release-moment-restored-grandma-1366x768-ru.png` | Saved-practice moment restored with Grandma identity and CPU recipe |
| `release-replay-grandma-1366x768-ru.png` | `replay.html` reproducing recorded Grandma fight with matching status |
