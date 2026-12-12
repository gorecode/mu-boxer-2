# Fight cues

One-shot gameplay cues: the shared path from a combat event to its
presentation. A cue is a **name** plus the **context captured when it fired**
(position, facing, aim); the presentation layer resolves how it looks from that
context alone. Combat rules stay untouched, and no fight screen is edited —
every host that draws through `FightRenderer` shows a cue the renderer
registers.

Module: `scene-lab/src/fight/cues.ts` (`presentation` layer).

## Contract

- **Exact name.** `CueRegistry.dispatch` runs only the handler registered under
  the cue's own name; an unregistered name presents nothing and never throws.
- **One-shot.** One dispatch runs its handler once. The registry keeps no cue
  state — no queue, no dedupe, no clock — so the host's own effect list,
  timing (`update`) and reset (`clear`) remain the only boundaries.
- **Captured context.** A handler reads the cue, never live fight state.

## Current caller

`officer.shot.release` — the Officer's muzzle flash (#521, #522, #643). The
release event of `fight/shot.ts` maps to one cue with the released muzzle
position, the shooter's facing and the fired aim; `muzzleFlashHandler` spawns
one warm star with a bright core into the renderer's own effect list for 50 ms,
angled along the fired line and mirrored with the facing. Reduced motion keeps
the same flash smaller. The renderer owns the clock and the reset; a flash that
a multi-step frame spawned still gets its first full draw. Every host that draws
through `FightRenderer` shows it: Story, Versus, practice and the animation
viewer. Checks: `scene-lab/tests/fight-cues.test.ts` and
`scene-lab/tests/officer-muzzle-flash.spec.ts`.

## Wiring a new cue

1. **Declare it.** Add a member to the `Cue` union in `cues.ts`: its name and
   the payload the presentation needs. Keep the payload to what was true when
   the cue fired.
2. **Map it.** In `cueFromEvent`, return exactly one cue for the event that
   fires it and `null` for everything else — an interrupted windup or a
   canceled start must produce no cue.
3. **Present it.** Write a handler factory next to the effect (or inside
   `FightRenderer`) and register it once in the renderer constructor with
   `this.cues.register(name, handler)`. The handler owns its look only; the
   renderer keeps owning the clock and the reset.

A host with reduced motion may present a smaller version of an effect inside
its handler, as the muzzle flash does.
