# Angelika release acceptance (#1090)

Angelika (Анжелика) is promoted from the staged #1092/#1091 identity to the
released `angelika` fighter in the public pickers, Free Practice and the real
`service` Story chapter in the dressing room. No art, balance, profile or CPU
difficulty values changed in this release: the approved base-v1/normals-v1 kit
and the named `angelika` policy are reused as registered.

## Revisions

- Before: published Pages deployment from run
  [`51499196321`](https://github.com/gorecode/mu-boxer-2/actions/runs/51499196321)
  at `2885826f0e77a1a91ada76cdbbb1e2e472d7382c` (`origin/main` at branch start).
- After: local preview of this release branch based on that revision. The
  post-merge Pages deployment revision and public acceptance are recorded in the
  PR/issue after the normal main deployment.

## Before / after captures (full viewport, 1366×768)

| State | Locale | Before (production Pages) | After (this branch) |
| --- | --- | --- | --- |
| Public Versus roster, P1 Angelika picked | ru | `before/versus-select-1366x768-ru-before.png` (5 cards) | `release-versus-select-angelika-1366x768-ru.png` (6 cards) |
| Public Versus roster, P1 Angelika picked | en | `before/versus-select-1366x768-en-before.png` (5 cards) | English roster asserted in `versus-select.spec.ts` acceptance matrix; see also `versus-strip-nav.spec.ts` |
| Public Versus arena step with both seats ready | ru | — | `release-versus-arena-step-1366x768-ru.png` |
| Free Practice setup, trainee and partner Angelika | ru | `before/free-practice-1366x768-ru-before.png` (5 choices) | `release-free-practice-angelika-1366x768-ru.png` (6 choices) |
| Story `service` cutscene opens | ru | `before/story-service-cutscene-1366x768-ru-before.png` | `release-story-service-cutscene-1366x768-ru.png` |
| Story `service` fight starts | ru | `before/story-service-placeholder-1366x768-ru-before.png` (`story-dummy` placeholder in dressing room) | `release-story-service-start-1366x768-ru.png` (real `angelika`, dressing room, 90/90) |

## In-game release states (1366×768, ru, production lighting)

| File | State |
| --- | --- |
| `release-story-service-cpu-contact-1366x768-ru.png` | Named CPU Angelika lands a grounded hit on the idle Boxer |
| `release-story-service-loss-1366x768-ru.png` | Real loss result; Retry is offered, Continue is hidden |
| `release-story-service-retry-1366x768-ru.png` | Retry restores the same dressing room, `angelika` opponent and 90/90 health |
| `release-story-service-fall-1366x768-ru.png` / `release-story-service-grounded-1366x768-ru.png` | Real airborne fall → grounded/KO frames during the won retry (arena crops); the dedicated hurt pose is in the existing #1092 stand evidence |
| `release-story-service-win-1366x768-ru.png` | Win result; Continue advances to the Queue checkpoint |
| `release-story-service-queue-1366x768-ru.png` | Queue chapter cutscene opens after the service win |
| `angelika-story-service-dressing-room-1366x768-ru.png` | Real production Game host on `service` with the dressing-room arena (arena crop) |
| `release-versus-angelika-p1-facing-right-1366x768-ru.png` | Human P1 Angelika starts `angelikaNearPalm`; right-facing kit unmirrored |
| `release-versus-angelika-p2-facing-left-1366x768-ru.png` | Human P2 Angelika starts `angelikaNearPalm`; mirrored kit faces left |
| `release-versus-angelika-cpu-p1-facing-right-1366x768-ru.png` | Human P1 Angelika vs CPU Boxer |
| `release-versus-angelika-cpu-p2-facing-left-1366x768-ru.png` | Human P1 Boxer vs named CPU Angelika in seat p2; CPU starts its kit |

The DEV fight stand lineup picker, Animation Viewer selector/direct link,
Camera/Lighting/Get-up labs and pinned art checks remain covered by
`angelika-fighter.spec.ts` (existing evidence under `docs/verification/issue-1092/`,
captures not overwritten here).

## Review notes

- Six public cards fit whole with portraits, seat markers and complete localized
  names at 1366×768 and 1024×768 in RU/EN; the roster column widens to 650px on
  wide desktops while the seat actions keep their full labels. Below that the
  roster keeps its own horizontal scroll and pointer/keyboard reveal.
- The dock title wraps instead of clipping behind the first card when the
  `Mouse: P*`/`Мышь: P*` target text is present.
- Free Practice offers Angelika in both columns (trainee and dummy) at 1366×768
  and keeps the existing responsive setup matrix.
- Story `service` is a live fight in the authored dressing room: the CPU closes
  in, loses/retries through the shared result screen, and a win proceeds directly
  to `queue`. The two remaining placeholder fights (`queue`, `bandit`) keep the
  temporary mannequin label.
- Balance/profile note: the approved measured silhouette is shorter than the
  Boxer's high jab line, so the browser win path uses the existing grounded low
  strike/crouching guard; this release adds no new art, hitboxes or balance.
