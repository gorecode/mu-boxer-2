# Slider · Encore

Approved implementation source for «На бис», the standing Heavy Punch with a short advancing step and one simultaneous double-palm contact.

- [Approved GIF](encore-double-palette.gif), [quarter-speed playback](encore-double-slow.gif) and [all eight preview frames](frame-review.jpg).
- [Palette and mane comparison](appearance-review.jpg), [measurement notes](appearance-check.json) and [registered source cels](registration.json).
- Runtime pose order is the existing stance, `listen2`, `double-drive`, `double-hit`, `double-release`, `double-recover`, and the usual stance transition. Hold the head tilt and listening beat long enough to read the joke. Preserve the final round of complexion and hair fixes, including the shorter mane at contact and release. Keep the pelvis, torso and knees active through the step and recovery.
- `double-hit` is the sole contact pose. The two palms appear at different heights and resolve as one blow. The short forward step and the longer reach belong to the action. Preview timing, screen-space distance, and Boxer-specific reaction pictures describe the demo. Use the existing runtime scale, bindings, guard and opponent-reaction systems, with combat values calibrated in the real fight. The demonstration Boxer cels and jab control are reference assets.
- The current jabs and base kit already have runtime registration. Preserve their behavior and use their common Slider scaling when converting these sources. The anchor and artwork in this handoff define the pose-to-pose relationship at source scale. [Source integrity checks](checksums.sha256).
