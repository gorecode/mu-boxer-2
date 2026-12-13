# Officer grounded normals

The owner delegated visual selection and swarm handoff. This package contains five locally verified new clips. Use the exact PNGs in `frames/` and use the matching normal- and quarter-speed GIFs in `preview/` as the visual contract. The original Officer idle and crouch are included as registration references. Novel prepared and contact cels use `<move>-prepare.png` and `<move>-contact.png`.

The left-facing art shares a 760 × 590 canvas, ground anchor (466, 570), and game scale 1.07. The extra space is on the right, and the original ground anchor remains in place. Mirror from the same origin. Hold the planted support through the move, measured in `registration.json`. A lifted foot may disappear from the floor envelope as it should. Recover with the prepare cel once and then return to the entry stance. The front and rear standing kicks have different planted feet and different art.

| Clip | Input used in the spec | Prepare | Contact drawing | Retract |
| --- | --- | ---: | ---: | ---: |
| `crouch-punch` | Down + Light | 60 ms | 70 ms | 50 ms |
| `lead-kick` | Lead Kick | 80 ms | 90 ms | 60 ms |
| `rear-kick` | Rear Kick | 110 ms | 110 ms | 70 ms |
| `crouch-kick` | Down + Lead Kick | 80 ms | 80 ms | 60 ms |
| `sweep` | Down + Back + Lead Kick | 110 ms | 100 ms | 90 ms |

Only the contact drawing is a candidate for an active melee zone. Recreate the visual phase timing and stage it with the existing normal hit, guard, whiff and recovery rules separately from the GIF’s 540 ms lead-in and 840 ms tail. Preserve stationary roots and registered contact shapes. Use the normal combat outcome and recovery convention of the corresponding existing ground move for initial tuning.

The new artwork was checked against original Officer art, the documented references, the decoded GIFs and registered footholds. The guide and combat checks in each issue are for the runtime integration. See `REFERENCES.md` for the motion sources.
