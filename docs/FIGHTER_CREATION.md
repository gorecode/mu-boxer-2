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
