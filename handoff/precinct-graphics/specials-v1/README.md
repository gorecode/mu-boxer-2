# Officer specials prototype handoff

The owner approved all three prototypes for implementation on 2026-12-14. The GIFs are timing and staging references built from published game sprites. They are not finished runtime assets or balance settings.

| Move | Normal speed | 4× slow |
| --- | --- | --- |
| Gun, straight shot evaded by crouching after the flash | [GIF](shot-straight.gif) | [GIF](shot-straight-slow.gif) |
| Gun, downward shot reaches a crouched Boxer | [GIF](shot-down.gif) | [GIF](shot-down-slow.gif) |
| Case Closed, folder hits and papers scatter | [GIF](folder-hit.gif) | [GIF](folder-hit-slow.gif) |
| Case Closed, folder meets a raised guard | [GIF](folder-block.gif) | [GIF](folder-block-slow.gif) |
| Come With Me, sliding baton lunge hits | [GIF](slide-hit.gif) | [GIF](slide-hit-slow.gif) |
| Come With Me, lunge stops against guard | [GIF](slide-block.gif) | [GIF](slide-block-slow.gif) |
| Come With Me, a retreat out of range makes the lunge whiff | [GIF](slide-whiff.gif) | [GIF](slide-whiff-slow.gif) |

[Decoded contact sheet](contact-sheet.jpg) · [Timings and source hashes](timelines.json) · [Preview renderer](build-preview.py)

The approved direction uses the Officer's existing stance and costume, a visible in-flight shot, a tan tabbed folder with loose pages, and a grounded forward slide with one baton contact. The renderer is a standalone animation study. The PNG-free source inputs are the published fight WebPs and fight `manifest.json` from revision `4120406bf86d5f66c8246f59934e8815e63a5984`. The timings file records the exact WebP hashes. All seven standard loops and the three responsive gallery layouts were checked in Chromium. Each slow GIF has the same decoded images as its normal counterpart and four times the frame holds.
