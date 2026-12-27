# Bandit fight proportions (#1172)

This registration follows the office face-off. The standing key puts Bandit's head slightly above Boxer's and gives his jacket more room across the shoulders. The far elbow opens outward in the standing silhouette, and the low poses stay compact. The new short straight follows the approved near ring-hand choreography.

The 52 [source PNGs](../../../../assets/prototypes/gameplay/bandit-proportions-v2/poses/) supply 85 registered slots for the base kit and the complete released attack set, including the dedicated left-facing Red 9 can artwork. [The runtime ledger](runtime-assets.json) records the source and WebP hashes, measured registration, exact crop and sampling factor for each slot. Each unique source has one lossless runtime WebP, capped at 720 pixels on its longest edge. Runtime draws share reused images through the existing sprite cache.

Gameplay keeps the approved attack boxes and timing. For the new art, the ring-hand straight contact and the rear-kick toe are placed inside their existing active boxes. The versioned runtime registration is loaded through the shared fight renderer, including Versus, Story, practice and the animation viewer.

[Reference comparison and verification](../../../../docs/verification/issue-1172/README.md)
