# Bandit fight proportions (#1172)

This registration follows the office face-off. The standing key puts Bandit's head slightly above Boxer's and gives his jacket more room across the shoulders. The far elbow opens outward in the standing silhouette, and the low poses stay compact. The new short straight follows the approved near ring-hand choreography.

The 52 [source PNGs](../../../../assets/prototypes/gameplay/bandit-proportions-v2/poses/) supply 85 registered slots for the base kit and the complete released attack set, including the dedicated left-facing Red 9 can artwork. [The runtime ledger](runtime-assets.json) records the source and WebP hashes, measured registration, exact crop and sampling factor for each slot. Each unique source has one lossless runtime WebP, capped at 720 pixels on its longest edge. Runtime draws share reused images through the existing sprite cache.

Gameplay keeps the approved attack boxes and timing. The near and far fists, rear-kick toe and running headbutt contact are registered inside their active boxes. The versioned runtime registration is loaded through the shared fight renderer, including Versus, Story, practice and the animation viewer.

Angelika’s Last Dance attaches its loop to the leading boot at `(465, 632)` in the released `hurt.webp`. The simulation and the renderer use the same frame registration for the latch and tug.

The browser checks capture the standing silhouette, crouch, near straight contact and Story office at 1366×768 in Russian. Their `verification-evidence` artifacts are linked on [PR #1176](https://github.com/gorecode/mu-boxer-2/pull/1176). The [archived comparison](https://github.com/gorecode/mu-boxer-2/tree/334c4de3f6c551a4e725d4e2d8e7adfdba310937/docs/verification/issue-1172) contains the original face-off landmarks and the earlier scale experiments.
