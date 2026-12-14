# Replay arena status after a late art failure (#749)

The Replay page keeps the latest import or validation result on `#replay-status`
and reports arena readiness and failure separately on `#replay-arena-status`.
A late manifest failure can no longer replace the accepted recording's match
result; Play stays tied to the renderer and the arena line says why it is
disabled.

## Chrome captures

Captured in Google Chrome from local preview builds with the Officer replay
fixture; the manifest request is held until the recording validates, then fails
with HTTP 500. `before` is `a7908af`, `after` is `29d92bf`.

| File | State | Size | Locale |
| --- | --- | --- | --- |
| `before-a7908af-1366x768-ru-late-art-failure.png` | match shown, Play disabled, no explanation | 1366×768 | ru |
| `after-29d92bf-1366x768-ru-accepted-arena-pending.png` | match accepted while the arena is still loading | 1366×768 | ru |
| `after-29d92bf-1366x768-ru-late-art-failure.png` | match preserved, arena failure explains disabled Play | 1366×768 | ru |
| `after-29d92bf-1366x768-ru-art-ready.png` | delayed art succeeds, Play enabled | 1366×768 | ru |
| `after-29d92bf-1366x768-ru-invalid-file-failed-art.png` | invalid file reason and arena failure both visible | 1366×768 | ru |
| `after-29d92bf-390x844-ru-late-art-failure.png` | portrait layout of the same failure | 390×844 | ru |
| `after-29d92bf-844x390-ru-late-art-failure.png` | landscape layout of the same failure | 844×390 | ru |

## Automated coverage

`scene-lab/tests/fight-replay.spec.ts` runs these orderings in Chrome:

- `a delayed Replay module keeps the picker disabled and validation independent of the art (#671)`
  now also checks the arena line moves from loading to ready without touching the
  match result.
- `a failed arena art load does not disable the Replay picker or validation (#671)`
  imports a valid recording and a refused replacement while the arena line
  reports the failure.
- `a late arena failure after an accepted recording keeps the match result and explains disabled Play (#749)`
  delays the manifest, validates the recording first, then fails it and asserts
  the preserved match, enabled Check, disabled Play and the visible reason.
