# Generation notes

The approved design master is `handoff/fighters/angelika/base-v1` pinned at `b531642424cea5fa4f60e34fbed7a558f76a58c6` (source `source/idle-master.png`, pose `poses/idle-a.png`). Its `idle-a.png` is copied here byte-for-byte. For generation the master source was flattened over the preview beige `#c4b6aa`; no pixel of the master was edited.

The selected `source/far-backhand-sheet-v4.png` was generated through Polza's `/api/v1/media` with `openai/gpt-image-1.5`, `quality: high`, `aspect_ratio: 3:2`, transparent PNG background and the master as the single reference image. Request id `gen_2246873156731826177` (16.5 RUB), prompt length 2954 characters. The exact prompt is `source/prompt.txt`. Two full-body cels were requested in one row (left preparation, right contact) so both keys share one model state and scale; the cels were then cut with a 12 px transparent margin into `poses/prep.png` and `poses/contact.png`. No pixel repaint, colour filter, pasted head or limb reuse was applied.

Earlier requests tried a single contact or preparation cel at `2:3` from the same master. They were rejected before packaging and shown in `audit/rejected-options.jpg`:

| Attempt | Model / quality | Request id | Decision |
| --- | --- | --- | --- |
| `contact-v1` | `openai/gpt-image-1.5` high | `gen_2246870345315545089` | Horizontal arm at shoulder height read as a palm-up offer; rejected |
| `contact-v2` | `openai/gpt-image-1.5` high | `gen_2246871064817463297` | Hand raised near head level, too high for mid contact; rejected |
| `prep-v1` | `openai/gpt-image-1.5` high | `gen_2246871064840531969` | Good cross-body sleeve, but near hand hung down and palette drifted lighter; superseded by the sheet |
| `contact-v3` | `openai/gpt-image-2.6-sunburst` high | `gen_2246872019329249281` | Arm stayed folded at chest instead of extending; rejected |
| `prep-v2` | `openai/gpt-image-2.6-sunburst` high | `gen_2246872013972074497` | Cross-body sleeve held, but near hand hung down and palette drifted; superseded by the sheet |

The earlier single-cel prompts are preserved in `source/prompts/`. Rejected sheets are kept only as the comparison board; they are not selectable frames. The hand in the selected contact key leads with the back of the hand and the palm turns inward/down; the sleeve crosses the robe front, the far shoulder advances and the near shoulder pulls back. The model still redrew fine facial/hair hatching and folds, and the new stance is about 5% wider than `idle-a`; both slippers share the registered ground line and the base measurement tolerances pass.
