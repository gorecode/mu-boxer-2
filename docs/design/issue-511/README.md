# #511 — data-driven fighters: presentation captures

Full-viewport screenshots, real Chrome, RU (one EN pair), reviewed by eye.

- `before/` — base revision `9ca8045` (#519): the intro card has no lineup row.
- `after/` — branch head with this change; the stand's intro card gains the
  roster-derived lineup row, the Officer launches in either seat, the mirror
  carries the P1/P2 plates, the pause card gains «Сменить состав».

| File | Viewport | Locale | State |
| --- | --- | --- | --- |
| `*/intro-default-1366x768.png` | 1366×768 | ru / en | loaded intro, default matchup |
| `*/intro-default-390x844.png` | 390×844 | ru | loaded intro, lineup row wrapped |
| `*/intro-default-320x568.png` | 320×568 | ru | loaded intro, lineup row wrapped |
| `*/intro-default-844x390.png` | 844×390 | ru | loaded intro, landscape |
| `after/intro-default-rotated.png` | 390×844 after 844×390 | ru | open card rotated |
| `after/intro-officer-1366x768.png` | 1366×768 | ru | opponent select = Officer; the card preview re-stages |
| `after/fight-officer-p2-1366x768.png` | 1366×768 | ru | fighting, Officer in seat two, HUD УЧАСТКОВЫЙ 240/240 |
| `after/fight-officer-p1-1366x768.png` | 1366×768 | ru | fighting, Officer in seat one |
| `after/fight-mirror-worker-1366x768.png` | 1366×768 | ru | fighting, Worker mirror with P1/P2 plates |
| `after/pause-officer-1366x768.png` | 1366×768 | ru | paused officer fight, «Сменить состав» reachable |

Reproduce with `node tests/capture-issue-511.mjs <baseUrl> <outDir>`.
