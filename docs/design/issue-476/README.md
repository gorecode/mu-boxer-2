# Issue #476 — a held combat touch must not activate the pause card

Evidence for the pause-card click consumption: a touch pointer held on a
combat control when the versus pause opens synthesizes a trusted click at the
finger when it lifts, and that click used to act on the pause card. Routes:
hold a combat control, press Escape, lift in place, then resume with a fresh
tap where the card survived.

- `before/` — revision `af06302` (the claim commit, pre-fix).
  `a2` shows the 844×390 round already back in fighting after the in-place
  Dodge lift — the click hit the hidden-behind-the-card Resume button, so the
  fresh-resume shot does not exist. `b2` shows the 360×800 card switched to
  the devices panel by a Dodge lift. `c2` shows the worst route: the pending
  technique's lift hit «В ГЛАВНОЕ МЕНЮ» and quit the match to the main menu.
- `after/` — revision `75d5373` (fix). The pause samples the held touch
  pointers and the card consumes their clicks: `a1` keeps the release notice
  while the finger is down, `a2`/`b2`/`c2` keep the card on its menu panel
  after each in-place lift, and `a3`/`c3` show the fresh resume acting with
  no replayed input.

Every shot: full viewport, locale RU, real Chrome touch through CDP
`Input.dispatchTouchEvent`, desktop Chrome on Linux, device scale 1. The
844×390 route holds Dodge at the Dodge∩Resume overlap; the 360×800 routes
hold Dodge and a pending technique at their own buttons. Produced by
`scene-lab/tests/capture-issue-476.mjs` against each revision's own build
served by `vite preview`.
