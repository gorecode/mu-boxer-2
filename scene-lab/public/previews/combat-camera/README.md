# DEV combat-camera previews

Full-viewport captures of the settings DEV tab and the real `fight.html` runtime,
Chromium at deviceScaleFactor 1 and the listed CSS sizes. `before/` is the
baseline `origin/main` build (`d1c939f`): the DEV tab has only the hitbox row.
`after/` is the implementation commit `d681b9b`: the same tab adds the
«Боевая камера» switch, default on, and `dev-camera-selected-*` frames reach it
with keyboard focus (gold outline). RU covers all six acceptance sizes; EN is
shown at 390×844 and 1920×1080.

`fight-<size>-camera-off.jpg` and `fight-<size>-camera-on.jpg` are `.arena-shell` captures of the same quiet
`fight.html` state after an identical deterministic restart with no input; the
stored `dev.combatCameraEnabled` selects the identity view or the follow camera.
`camera-datasets.json` records the arena attributes for both modes: model time
differs by at most one fixed frame, positions, phase and HP match.

Regenerate with `CAPTURE_COMBAT_CAMERA=1 npx playwright test tests/combat-camera-capture.spec.ts --project=desktop`
after `npm run build`; the same spec on a pre-change build produces `before/`.
