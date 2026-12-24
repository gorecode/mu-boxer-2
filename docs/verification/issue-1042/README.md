# Bandit release acceptance (#1042)

Bandit (Бандит) is promoted from the staged #1042 identity to the released
`bandit` fighter in the public Versus roster (both human PvP seats and the CPU
opponent picker), Free Practice (trainee and partner), the DEV fight stand,
Animation Viewer, Camera/Lighting/Get-up labs and the real `bandit` Story
chapter in the manager's office before the epilogue. No art, balance, profile,
hitbox or CPU difficulty values changed: the approved base-v1, normals-v1 and
named CPU policy are reused as registered.

## Release trace

- Release owner: enikey87 (task #1042); implementing executor: deepseek.
- Approved base art: [handoff/fighters/bandit/base-v1](../../../handoff/fighters/bandit/base-v1)
  pinned at `ad48f3abfd6babd7fafeb2f7b5d93ec029cc6190`, recorded in
  [handoff/fighters/bandit/manifest.json](../../../handoff/fighters/bandit/manifest.json)
  with `intent: playable`, `promotionIssue: 1042`, `storyChapter: bandit`.
- Approved grounded offense: [handoff/fighters/bandit/normals-v1](../../../handoff/fighters/bandit/normals-v1)
  pinned at `69755112d93e1d72bb2740d94f828925953de324` (#1051–#1059, evidence
  under `docs/verification/issue-1051/` … `issue-1059/`).
- Approved named CPU prerequisite: #1050, production `bandit` policy for both
  CPU seats, evidence under [docs/verification/issue-1050/README.md](../issue-1050/README.md).
- Staged base prerequisite: #1043, evidence under
  [docs/verification/issue-1043/README.md](../issue-1043/README.md).
- Implementation base: `b095e89a35c4c592c93c3ccc53bce5cfc62ddca7` (`origin/main`
  at branch start, the merged Angelika release #1120), merged with
  `origin/main` at `12d0ca502ce914e606fe795f7e74d69e2bf648d8` (the merged Grandma
  release #1122), preserving both releases on the eight-card public roster.
- Merge SHA and deployed-revision acceptance: recorded in the merged PR and its
  `factory-publication:v1` handoff after the normal main Pages deployment. The
  deployed production revision is verified separately by the publication owner;
  this checkout is the local implementation preview.

## Revisions

- Before: published Pages deployment from run
  [`51522256668`](https://github.com/gorecode/mu-boxer-2/actions/runs/51522256668)
  at `b095e89a35c4c592c93c3ccc53bce5cfc62ddca7` (six public cards).
- After: local preview of the merged release branch including Grandma #1122 and
  Bandit #1042 (eight public cards).

## Before / after captures (full viewport, 1366×768)

| State | Locale | Before (production Pages) | After (this branch) |
|---|---|---|---|
| Public Versus roster, P1 Bandit chosen | ru | `before/versus-select-1366x768-ru-before.png` (6 cards, no Grandma or Bandit) | `release-versus-select-bandit-1366x768-ru.png` (8 cards, Grandma and Bandit cards) |
| Public Versus roster, P1 Bandit chosen | en | `before/versus-select-1366x768-en-before.png` (6 cards) | `release-versus-select-bandit-1366x768-en.png` (8 cards, all names one line) |
| Public Versus arena step, both seats ready | ru | — | `release-versus-arena-step-1366x768-ru.png` |
| Free Practice setup, Bandit trainee and partner | ru | `before/free-practice-1366x768-ru-before.png` (6 choices, no Bandit) | `release-free-practice-bandit-1366x768-ru.png` (8 choices; Bandit in both columns, CPU recipe) |
| Story `bandit` cutscene opens | ru | `before/story-bandit-cutscene-1366x768-ru-before.png` | `release-bandit-story-cutscene-1366x768-ru.png` |
| Story `bandit` fight starts | ru | `before/story-bandit-placeholder-1366x768-ru-before.png` (`story-dummy` placeholder in manager's office) | `release-bandit-story-start-1366x768-ru.png` (real `bandit`, manager's office, 90/90) |

## In-game release states (1366×768, ru, production lighting)

| File | State |
|---|---|
| `release-bandit-story-cpu-attack-1366x768-ru.png` | Named CPU Bandit opens a visible grounded attack |
| `release-bandit-story-loss-1366x768-ru.png` | Real loss result; Retry offered, Continue hidden |
| `release-bandit-story-retry-1366x768-ru.png` | Retry restores the same manager's office, `bandit` opponent and 90/90 health |
| `release-bandit-story-win-1366x768-ru.png` | Real win through keyboard inputs; Continue offered |
| `release-bandit-story-epilogue-1366x768-ru.png` | Win advances directly into the existing epilogue |
| `release-bandit-menu-completed-1366x768-ru.png` | Epilogue completion returns to the menu with no Continue |
| `release-bandit-warmup-attack-1366x768-ru.png` / `release-bandit-warmup-guard-1366x768-ru.png` / `release-bandit-warmup-response-1366x768-ru.png` | Warmup: visible Bandit attack, low-guard defense with no damage, low strike in the recovery window |
| `release-bandit-street-attack-1366x768-ru.png` / `release-bandit-street-guard-1366x768-ru.png` / `release-bandit-street-response-1366x768-ru.png` | Street: visible Bandit attack, low-guard defense with no damage, low strike in the recovery window |
| `release-versus-bandit-p1-facing-right-1366x768-ru.png` | Human P1 Bandit starts `banditNearStraight`; right-facing kit unmirrored |
| `release-versus-bandit-p2-facing-left-1366x768-ru.png` | Human P2 Bandit starts `banditNearStraight`; mirrored kit faces left |
| `release-versus-bandit-cpu-p2-facing-left-1366x768-ru.png` | Human P1 Boxer vs named CPU Bandit in seat p2; CPU starts its kit |

## Verification notes

- Public picker: all eight cards fit whole with portraits, seat markers and
  complete one-line RU/EN names at 1366×768, 1024×768 and wider desktops; the
  roster strip keeps its own overflow/navigation and reveal below that (mobile
  320×568, 390×844, 844×390, 768×1024, rotation and 200% zoom covered by
  `versus-select.spec.ts`, `versus-stacked-layout.spec.ts`,
  `versus-strip-nav.spec.ts`, `versus-roster.spec.ts`,
  `versus-roster-reveal.spec.ts`). Existing design screenshot baselines were
  not updated; only the new #1042 captures are added.
- Story: the real `bandit` chapter enters from natural cutscene end and skip,
  stages the released `bandit` in `mfc-manager-office`, loses/retries on the
  same identity and arena, wins through real inputs and advances directly to
  `epilogue`; playing the epilogue clears the save and returns to a menu without
  Continue (`bandit-arena.spec.ts`, `bandit-release.spec.ts`,
  `game-page.spec.ts`, `game-campaign-continue.spec.ts`, `gamepad-route.spec.ts`).
- Named CPU and counterplay: the production `bandit` policy drives either CPU
  seat with the complete grounded kit; fixed-step evidence in
  `bandit-policy.test.ts` covers both seats/facings, seeded openings, guard
  reactions and recovery-punish windows, live replay and saved-practice restore;
  the browser counterplay case demonstrates a visible attack, legal low guard
  and a landed low strike in the recovery window on both Warmup and Street.
- DEV surfaces, exports and labs: the fight stand lineup selector, Animation
  Viewer selector/direct link, Camera/Lighting/Get-up labs, runtime handoff
  ledger, human base controls, hit/knockdown/get-up/KO, training-moment and
  replay codecs are covered by `bandit-fighter.spec.ts`,
  `bandit-fighter.test.ts`, `bandit-policy.test.ts` and `free-practice.test.ts`.
- Balance/profile: no new art, hitboxes, timing, damage or pacing. The approved
  silhouette stays below the Boxer's standing high jab line, so the Story
  victory and counterplay paths use the existing grounded crouching guard and
  low strike; no difficulty value differs.

## Checks

- `cd scene-lab && npm run check` — typecheck, lint, 2952 unit tests and build
  passed after the #1122 merge.
- Desktop browser: `bandit-release.spec.ts`, `bandit-arena.spec.ts`,
  `bandit-fighter.spec.ts`, `practice.spec.ts` (full suite incl. Bandit),
  `angelika-release.spec.ts`, `grandma-release.spec.ts`, `game-page.spec.ts`
  (full route), `gamepad-route.spec.ts`, `game-campaign-continue.spec.ts`,
  `story-dummy.spec.ts`, `story-dummy-fall.spec.ts`,
  `story-temporary-fights.spec.ts`, `versus-select.spec.ts`,
  `versus-cpu-pick-arrows.spec.ts`, `versus-roster-reveal.spec.ts`,
  `versus-roster.spec.ts`, `versus-strip-nav.spec.ts`,
  `versus-stacked-layout.spec.ts`, `versus-mouse-pick.spec.ts`,
  `queue-arena.spec.ts`, `animator-fighter.spec.ts`,
  `angelika-fighter.spec.ts`, `grandma-fighter.spec.ts` and
  `slider-fighter.spec.ts` passed.
- Mobile browser: `versus-select.spec.ts --project=mobile` passed (10 tests).
- Existing routed scenes outside Bandit (`worker`, `precinct`, `animator`,
  `slider`, `service`, `queue`) remain green in the full-route specs.
