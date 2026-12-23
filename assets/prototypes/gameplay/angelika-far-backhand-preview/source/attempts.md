# Requests and selection

All requests used the base master reference (`handoff/fighters/angelika/base-v1/source/idle-master.png`, pinned at `b531642424cea5fa4f60e34fbed7a558f76a58c6`, flattened over `#c4b6aa`).

| Step | Endpoint / model | Size / quality | Request id | Outcome |
| --- | --- | --- | --- | --- |
| contact-v1 | `/api/v1/images/generations` `openai/gpt-image-1.5` | 2:3, high, transparent | `gen_2246870345315545089` | Rejected: flat palm-up offer at shoulder height. |
| contact-v2 | `/api/v1/images/generations` `openai/gpt-image-1.5` | 2:3, high, transparent | `gen_2246871064817463297` | Rejected: hand near head height, above mid band. |
| prep-v1 | `/api/v1/images/generations` `openai/gpt-image-1.5` | 2:3, high, transparent | `gen_2246871064840531969` | Considered; near hand hangs down, palette lighter. |
| contact-v3 | `/api/v1/images/generations` `openai/gpt-image-2.6-sunburst` | 2:3, high, transparent | `gen_2246872019329249281` | Rejected: arm stayed folded at chest. |
| prep-v2 | `/api/v1/images/generations` `openai/gpt-image-2.6-sunburst` | 2:3, high, transparent | `gen_2246872013972074497` | Considered; near hand hangs down, palette lighter. |
| selected sheet | `/api/v1/media` `openai/gpt-image-1.5` | 3:2, high, transparent PNG | `gen_2246873156731826177` | Selected: consistent preparation/contact pair in one model state; 2954-character prompt under the provider limit. |

Three first sheet attempts with longer prompts were refused before generation by the provider prompt-length limit (`sheet-v1` 3725, `sheet-v2` 3176, `sheet-v3` 3113 characters). The selected prompt was trimmed to 2954 characters. The source prompt is `source/prompt.txt`; earlier single-cel prompts are in `source/prompts/`. No runtime files were touched.
