# Angelika — Hot Set («Горячая укладка»)

Angelika shifts her weight back. Sharp points emerge among her curls, and a head flick launches a high fan of 12 distinct spikes. The launch uses three tapered silhouettes with fixed dimensions per spike. The swarm diverges into individually visible points. The existing hair, body and closed robe retain their registered proportions.

## Preview and source

- [Game-camera GIF](gifs/hot-set.gif) · [4× slower](gifs/hot-set-slow.gif) · [Mirrored GIF](gifs/hot-set-left.gif) · [Mirrored, 4× slower](gifs/hot-set-left-slow.gif).
- [Close-up](audit/spikes-close.jpg) · [All decoded frames in both directions](audit/hot-set-decoded.jpg) · [Crouch staging](audit/crouch-pass.jpg).
- Use [transparent character keys](poses/), [transparent spike variants](props/), and the [character registration and hair sockets](registration.json). The prop art points right by default. `projectile.tracks` records load and release positions in each cel's native pixel coordinates, plus the visual variant, size, angle and travel factors. Apply the same segment calibration to anchors and sockets, then reflect them together for left-facing launch. Each spike keeps its own dimensions through flight.
- The [preview timeline](timeline.json) records sample positions in preview pixels and durations in milliseconds. Use it for match-scale spacing and visual timing. Use the fixed-step action, projectile and collision systems for live behavior.
- [Source exports](source/) contain the original body cels and spike sheets. [Review](review.md) records the verified asset and playback properties.

## Runtime handoff

The proposed input is **Back → Forward + Lead Kick**, grounded and standing. The reveal provides an interruptible warning and the move releases once. The entire fan gives at most one hit or one block response. After the first resolution, remaining spikes can briefly continue as visual effects. An appropriately spaced crouch can pass below the complete high fan. Preserve a clear recovery window. Confirm the keyboard, pad, touch and named `angelika` CPU routes in [#1180](https://github.com/gorecode/mu-boxer-2/issues/1180).

This revision supersedes the earlier projectile art for #1180. The game baseline for staging is `9aacf2122a4fcd667e7bdc9c0139f4562f6b6061`.
