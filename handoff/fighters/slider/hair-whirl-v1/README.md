# Slider · Hair Whirl · selected v1

The owner selected the forward hair grab, one abrupt yank and an involuntary standing spin. The lock grows forward from the Slider's mane, closes around the defender's shoulders and upper chest, then retracts. The defender continues turning around their vertical axis with no voluntary actions until that finite reaction ends.

[Normal speed](hair-whirl.gif) · [Quarter speed](hair-whirl-slow.gif) · [Capture, yank and spin](beats.jpg) · [Capture close-up](grab.jpg)

- [Registration](registration.json) defines the exact Slider idle, reach and pull poses. Keep the approved body, hair mass around the head, costume, scale and anchors. Animate the distal lock separately. In the native reach pose the preview splits that part of the drawing at x634 in the y116–323 band. Place the main lock behind the defender and a closing curl in front. Keep the scalp connection visible during the yank and show the free rotation only after the release.
- The [Boxer front](poses/boxer-front.png) and [back](poses/boxer-back.png) keys were authored for this reaction, with consistent height and a feet-centered vertical axis. A narrower profile in the GIF represents projected width while turning. For other fighters preserve their own identities and use their own registered reaction art or a presentation fallback. The active role of the defender never comes from Worker move logic.
- The playable reach, throw rules, damage and duration are runtime tuning. The preview shows one grab and one yank, with a timed spin and no arena side exchange.
- [Pose preflight](preflight.txt) · [Checksums](checksums.sha256). Both GIFs have 26 matching cels at their respective speeds.
- Hair movement reference: [Sindel's MK3 animation archive](https://www.mortalkombatwarehouse.com/mk3/sindel/sprites/#finishers), poses f101–f114. The in-project Worker spin informs the brisk turning rhythm.
