# Fighter creation rules

Include these six states in the art brief for every new fighter. Use the
fighter's own sprites for all six before marking the base set ready for combat.

| State | Minimum art |
| --- | --- |
| `idle` | One frame of the fighting stance. |
| `walk` | One forward walk cycle. Play it in reverse for retreat if there is no separate backward cycle. |
| `crouch` (`sit`) | One crouching frame. |
| `block` | One standing guard frame. Add a crouching guard frame if low guard is available. |
| `hurt` | One dedicated frame that reads as taking a hit. It can also serve as the fallback for a special hit reaction. |
| `falling` | A falling frame and a grounded pose for knockdown. The grounded pose can also serve as the KO pose. |

Scope attacks separately: state each attack's controller and context intent in
the task — human input, a named CPU policy, or preview-only; story, versus,
practice or viewer. A human-input or animation-viewer test covers only that
slice. A move intended for a campaign opponent needs either a named-policy
fixed-step start case or a recorded owner decision that the CPU will not use it.
The full move checklist and worked cases are in the
[fight registry onboarding](FIGHTER_REGISTRY.md#move-controller-evidence).
Leave jumping unavailable when creating a fighter under these rules.

Check all six states in a fight before handing off the base set. Register the
fighter through the [shared fighter registry](FIGHTER_REGISTRY.md#adding-a-fighter-the-one-entry-onboarding-flow-517)
and verify that the fighter appears in the game modes and DEV tools. An idle-only
fighter can be registered earlier as a work in progress.

## Fighter silhouette and contact

Apply this check when integrating or releasing a fighter or changing their
sprite registration or hurt geometry. Use the actual fight stand for a base
handoff and a public fight for a release. Free Practice can isolate a contact.

1. Put the fighter and Boxer on the same floor line in their normal standing
   stances. Inspect a frame with the gameplay camera and HUD at the intended
   desktop size. Compare both whole silhouettes, their relative height and
   their foot placement against the matchup brief.
2. With the new fighter standing and unguarded, use real input to try a basic
   standing mid attack and a basic attack at a different height. Try them at
   close range, then use an out-of-range attempt to confirm a miss. Observe
   the active pose, visible contact, reaction and health. Verify that the
   rendered strike reaches the part of the body that receives the hit.
3. Treat a basic mid that clears the head of a standing opponent at close range
   as a mismatch unless the matchup brief documents the deliberate exception
   and a readable alternative. Record the lineup, revision, input, observed
   result and one or two representative frames. Capture another facing only
   when it affects the result.

## Approved fighter handoff

At the first owner approval of combat art for a new fighter, the lead files or
links one promotion issue and commits `handoff/fighters/<id>/manifest.json`.
Use the same ID as the fighter registry. The
[Animator manifest](../handoff/fighters/animator/manifest.json) is a real example.
The metadata points to the pinned source art, so existing art paths and assets
can stay in place.

- Set `intent` to `playable`, put the full commit permalink to the approved
  files in `approvedArt`, and put the GitHub issue number in `promotionIssue`.
  Set `storyChapter` to the intended chapter ID, or `null` while undecided.
  A public release without a Story chapter requires `storyChapter: null`
  and `storyOmissionDecision` linking to the owner's accepted exception.
- Set `intent` to `preview-only` for permanently preview-only art with an
  explicit owner decision. Include the same pinned `approvedArt` reference
  and a GitHub issue or comment permalink in `previewDecision`.
- Record the owner, required kit, actual blockers and public acceptance in the
  promotion issue. A tracked handoff can land before a runtime registration.
  A staged descriptor must use the same issue number as the manifest.

`cd scene-lab && npm run typecheck` checks the handoff directory and the
production registry offline. Release requires public picker availability and
the actual named-CPU Story encounter for the declared chapter. The
[fighter registry proof](FIGHTER_REGISTRY.md#where-the-mode-contract-is-tested-517)
covers how a single registration reaches the game and DEV tools. The lead
checks the real GitHub issue and records acceptance. The audit checks the
published revision for the affected routes.

For reused runtime drawings, bind exact copies to their source registration in
`sprite-sets.ts`. If the export crops or recalibrates the drawing, record the
approved transform and source and runtime hashes in the existing runtime-assets
ledger, and check that binding in the asset acceptance test.

Use the handoff directory for approved packages. Drafts and variants stay
with the art previews. A package outside the handoff directory starts this
contract when it is approved for the game. Boxer, Worker, and Officer shipped
before the manifest workflow, and the passive Story placeholder has its own
publication state.
