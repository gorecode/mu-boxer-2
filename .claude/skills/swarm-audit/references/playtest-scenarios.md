# Player scenario catalog

In a current-main snapshot audit, plan the four short smoke routes once and
select the regressions that cover the affected player journeys. Fold a matching
smoke route into the corresponding longer check if it exercises the same
assertions. In a published-range review, use only the routes relevant to the
item under review. Existing exact-revision evidence can cover assertions it
actually exercises. Treat test paths as references relative to the repository
root. Check the stage, roster, bindings and feature availability in the pinned
game revision.

Use desktop Chrome with default input on an isolated profile unless the
scenario needs a specific save, locale, viewport, difficulty or device. Mark
injected saves, network faults, virtual timers and emulated devices as setup.
Begin play at a public entry point and drive the real controls. For a live fight,
make decisions between exchanges and use short Playwright input batches.
Use an in-game pause to inspect and choose the next action when needed.

## Short smoke

| ID | Player route and observable result |
| --- | --- |
| S01 | From a fresh public menu, open Backstory with keyboard focus, skip back, visit Settings and start New Game. Look for meaningful focus, one transition, and Continue only if a save exists. A tap and a completed hold have distinct effects. |
| S02 | Open a Story fight from the menu, move and attack, pause, open the guide, resume and exit. Check the actual opponent and arena, a frozen fight during pause, clean input on resume and a usable menu after exit. |
| S03 | Enter Against CPU from the main menu. Use the mouse to choose the player, CPU and arena using the current selector controls. Start explicitly and verify the actual lineup and arena, CPU action, pause and exit. |
| S04 | Open the default Practice lesson. Try a wrong input, then complete the displayed combination twice and return. The error leaves Practice playable, successes count once each and the menu restores focus. |

## Targeted regressions

| ID | When to select | Player route and observable result |
| --- | --- | --- |
| R01 | Story progression, ending or release playability | Start a new run and complete the chapter order from the pinned `scene-lab/src/game/route.ts`. Check the expected opponent and arena, intentional stand-in labels, win-only advancement and the epilogue returning to a usable menu. The full route in `game-page.spec.ts` can cover the scripted sequence. |
| R02 | Saves, results or retry | Leave or reload a chapter. Continue starts that chapter's opening and a fresh fight. Retry after defeat restarts the same encounter. Cancel New Game to preserve the save, then verify intentional replacement and clearing after completion when in scope. |
| R03 | Cutscenes, loading or lifecycle | Tap, cancel a hold, complete a hold or let the scene finish. Observe the actual transition and clean input on the next screen. For asset recovery use a scoped failed request and verify Retry or exit without a late transition. |
| R04 | Story CPU, presets, move selection or combat cues | In the public fight observe several exchanges. Change stance or response, then try guard, duck or a counter where applicable. Record actual attack, cue and outcome. Verify that a brick, shot or pounce never displays Worker-only attack or shovel copy on another fighter. For pacing changes compare the affected difficulties and check that pressure and a usable response both exist. |
| R05 | Guard, recovery, dash or combo rules | Test a clean hit, correct or wrong guard and a whiff where relevant. Check pose, HUD, HP and guard against the action. At the wall, repeated crouching uppercuts must allow an actual defensive response. Use a fixed-step regression to prove bounded airborne extensions and control return for timing-sensitive changes. |
| R06 | Moves, fighter release, sprite or hurt geometry, or controller integration | Observe the intended human input and production CPU choice under legal conditions where applicable. Compare start, contact or whiff, recovery and visible cues. For releases and geometry changes, try a basic standing mid and a basic attack at another height on the unguarded fighter with the normal fight camera. Compare visible contact or whiff, HP and reaction. Confirm suspected discrepancies in Free Practice and check the [matchup criteria and exceptions](../../../../docs/FIGHTER_CREATION.md#fighter-silhouette-and-contact). |
| R07 | Versus selector, devices, rounds or rematch | Use the mouse from the public menu in both modes. Reach a later arena, go back or cancel, and verify ready state, lineup, arena and one explicit start. Check independent human inputs, CPU ownership or pad recovery, and reset on rematch where affected. |
| R08 | Settings, language, bindings or difficulty | Change a setting and follow it into the active route and across reload. Try a remap, a conflict or reset as relevant. Match displayed bindings to actual input. Story difficulty set from pause applies on the next fight launch. |
| R09 | Free Practice, roster or recordings | Stage the intended trainee and partner. Check idle, guard and CPU behavior or incompatible lesson feedback. Record a dummy action, play it back against guard and without it, and verify that control and results belong to the correct seat. |
| R10 | Training moments or combat-state migration | Export an active training moment, change state or reload and reimport it. Confirm the same identity, position, phase and next transition. Invalid input leaves the active moment usable. |
| R11 | Replay, replay compatibility or import races | Import a diagnostic recording for the running build. Play, seek and resume to the recorded outcome. A rejected or superseded replacement leaves the accepted replay and its position usable. |
| R12 | Workshop, labs or fighter publication | Open affected tools from Workshop and exercise one meaningful operation and the route home. A staged fighter with unmet prerequisites follows its DEV scope. For a release or release-ready fighter, enter the intended Story chapter and check the actual opponent, check both Versus modes and both Free Practice roles, and verify DEV and saved states as applicable. Report missing public availability with the existing promotion issue and its owner. |
| R13 | Relative fighter scale after release, sprite, registration or combat framing changes, or a snapshot with missing scale coverage | In public Versus, Free Practice or Story, use the normal camera and put the fighter and Boxer upright, grounded and visible together. Inspect the full frame. Record the head/foot landmarks and, if useful, approximate visible height ratio. Check whether the runtime reads as the approved character beside the other fighter and the surroundings. Confirm a suspect mismatch in a second view or standing exchange, with one or two evidence frames. Report visual scale separately from R06, including when both strikes and HP look correct. |

For a visible discrepancy, record the exact input and rendered state that
proves it. Capture a representative screenshot or a short clip if motion is
important. Use a focused browser replay to confirm an actionable finding,
especially when its underlying state tests are already green. Keep the saved
Markdown reports sufficient to reproduce findings after scratch is removed.

The swarm lead maintains this catalog when an accepted player contract changes
or an audit exposes a reusable gap. During active development, reconcile it
briefly in a regular audit. Keep stable IDs, retire redundant coverage, and put
one-off checks and execution results in the current run's reports.
