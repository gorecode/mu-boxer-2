# Grandma Low Tumble runtime export (#1144)

`export_runtime.py` exports the approved `specials-v2` Low Tumble timeline to the
fight runtime and writes the certified ledger.

From the repository root (Python 3 with Pillow and numpy):

```bash
python3 assets/prototypes/gameplay/grandma-low-tumble-v1/export_runtime.py
```

Outputs:

- Lossless, pixel-exact WebP character cels
  `scene-lab/public/art/fight/grandma-low-tumble-{0..8}.webp` (LFS-tracked via
  `*.webp`).
- `manifest.json` `grandmaLowTumble` registration entries.
- `combat-data.json` `geometry.grandmaLowTumble` measured hurt bands and
  `moves.grandmaLowTumble` move definition (`combat-data.ts` applies
  `GRANDMA_SCALE` scaling).
- `scene-lab/src/fight/grandma-tumble.ts` pure rotation, anchor and travel
  helpers (registered in `scene-lab/eslint/architecture.ts` and
  `docs/ARCHITECTURE.md`).
- `runtime-assets.json` ledger with source SHA-256 (checked against handoff
  `SHA256SUMS`), runtime and decoded RGBA hashes, GIF anchor match positions
  and errors, rotated silhouette bounds and hurt/hit tables.

The exporter is idempotent: re-running it on unchanged sources reproduces byte-identical
WebP, `combat-data.json`, `grandma-tumble.ts` and `manifest.json` outputs.
