# Angelika · standing Light far-hand backhand «За дверь!» — preview

Preview candidate for issue [#1094](https://github.com/gorecode/mu-boxer-2/issues/1094). This package holds the authored attack keys, registration and inspection boards only. No runtime grants, combat data, input or public picker changes are included: the issue requires the clip to be approved before live grants, and live binding waits for the shared `angelika` registry and base sprite set from [#1092](https://github.com/gorecode/mu-boxer-2/issues/1092) to land.

## Attack

A short diagonal far-arm backhand at chest height, as if sending someone out of the dressing room. The far sleeve crosses the front of the robe, the torso turns in opposition, the near arm stays back behind the near hip, and the empty open hand strikes with the back of the hand leading. The clip reuses the approved `idle-a` design master byte-for-byte and adds two keys: `prep` (far sleeve drawn across the front of the robe) and `contact` (short mid contact).

| Frame | File | Role | Scale | Anchor | Face / hair / slipper world px |
| --- | --- | --- | --- | --- | --- |
| `idle-a` | [poses/idle-a.png](poses/idle-a.png) | Reused base master, bytes unchanged | 0.206 | 361, 1535 | 22.12 / 58.56 / 46.35 |
| `prep` | [poses/prep.png](poses/prep.png) | Preparation; reused visually for recovery | 0.314 | 284, 1012 | 24.53 / 67.13 / 50.24 |
| `contact` | [poses/contact.png](poses/contact.png) | Contact key, inactive return | 0.314 | 259, 1011 | 24.63 / 65.70 / 52.44 |

Source sheet: [source/far-backhand-sheet-v4.png](source/far-backhand-sheet-v4.png) · prompt: [source/prompt.txt](source/prompt.txt) · attempts: [source/attempts.md](source/attempts.md) · generation notes: [prompts.md](prompts.md) · registration: [registration.json](registration.json) · preflight: [preflight.txt](preflight.txt) · verification: [verification.json](verification.json).

## Preview playback

- [gifs/far-backhand.gif](gifs/far-backhand.gif) — normal speed, canonical right-facing.
- [gifs/far-backhand-slow.gif](gifs/far-backhand-slow.gif) — ×4 slow, same decoded frames and palette.
- [audit/far-backhand.jpg](audit/far-backhand.jpg) — every unique key in both facings at game scale, unmasked limbs, no FX.
- [audit/comparison.jpg](audit/comparison.jpg) — per-cel game-scale comparison with the reused master, floor line, anchor and registered measurement segments in both facings.
- [audit/rejected-options.jpg](audit/rejected-options.jpg) — earlier generated alternatives and why they were not selected.

The preview timeline is `idle-a 360 ms → prep 70 ms → contact 70 ms active + 70 ms hold → prep 90 ms → idle-a 430 ms` (1090 ms loop including the preview entry/ready holds). GIF packing merges the held contact frame into one 140 ms decoded entry; both speeds decode to 5 entries with identical pixels and ×4 durations (360/1440, 70/280, 140/560, 90/360, 430/1720 ms). The `moves` entry in `registration.json` proposes the same four gameplay intervals as the far-hand light kit, `[70, 70, 70, 90]` ms (0.30 s), with an inactive preparation and recovery, one mid active window and a provisional contact zone of forward `88..128` and height `195..220` world units derived from the drawn hand. Those values are candidates for the later combat-model calibration, not installed gameplay.

## Checks

```sh
python3 .claude/skills/character-sprite-animation/scripts/check_frames.py \
  assets/prototypes/gameplay/angelika-far-backhand-preview/registration.json
python3 assets/prototypes/gameplay/angelika-far-backhand-preview/build_preview.py
```

- Frame preflight passes: reused `idle-a` matches the approved SHA-256 `dbb78e822916319a14e0ba14ec393bde9686b86b979d49eec3b0aebdfdd5856e` and registration; the new keys pass the base face (`17.91..26.32`), hair (`47.44..69.69`) and slipper (`38.01..54.69`) world-pixel bands with the base tolerances.
- Palette of opaque pixels is close to the master: mean RGB `132.1, 82.0, 72.1` and median `129, 78, 69` on `idle-a`, `134.1, 84.2, 74.4` / `131, 80, 71` on `prep`, `133.6, 83.3, 73.3` / `131, 80, 70` on `contact`.
- `build_preview.py` re-renders both GIFs, both audit boards, `verification.json` and `SHA256SUMS`; it verifies decoded GIF durations, identical frames between speeds, ≤256 colours per frame, the reused master hash and the source sheet hash.
- Preflight inspected every decoded key in both facings without FX. The renders are generated keys rather than traced pixels: face/hair line detail and robe folds differ from `idle-a`, stance spacing is about 5% wider on the new keys, and the near hand hangs back at the near hip instead of being hidden behind the torso. The far sleeve and hand remain the performing side in both facings. These known differences are recorded in `registration.json` and await independent visual review and owner approval before any live grant.

## Next implementation slice (not in this preview)

After the clip is approved and #1092 lands, wire the shared `angelika` identity and this rolling clip through the existing fighter registry, remappable DEV controls, Animation Viewer and combat input: two standing Light starts alternate near-to-far once both grants exist, a lone available slot stays usable, the far arm remains the performer under mirroring, with one active mid contact, hit/guard/whiff and real recovery, plus focused automated coverage and browser evidence. The named CPU witness belongs to #1091 and public release to #1090.
