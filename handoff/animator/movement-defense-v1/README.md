# Animator movement and defense

The owner approved these visual previews, including the added weight-transfer cel in the upright strut and the revised standing guard with both mitts over the head and the ears pinned back.

| State | Art | Visual reference |
| --- | --- | --- |
| Upright walk | The seven strut cels under [frames](frames), in the order listed in [registration.json](registration.json). The accepted extra drawing strut-load.png follows strut-2.png. | [GIF](strut.gif) · [4× slow](strut-slow.gif) |
| Standing guard | [guard-high.png](frames/guard-high.png), both mitts over the temples and ears folded back | [GIF](guard-high.gif) · [4× slow](guard-high-slow.gif) |
| Crouching guard | [guard-low.png](frames/guard-low.png), mask on the floor and both mitts over the head | [GIF](guard-low.gif) · [4× slow](guard-low-slow.gif) |
| Crouched hit | [hurt-low.png](frames/hurt-low.png), the mask and shoulders recoil while the rear supports stay low | [GIF](hurt-low.gif) · [4× slow](hurt-low-slow.gif) |

Forward drawing order is strut-0 → strut-1 → strut-pass-a → strut-2 → strut-load → strut-3 → strut-pass-b. The two idle drawings framing the GIF are from the existing [feral base handoff](https://github.com/gorecode/mu-boxer-2/tree/1800ec00e14931162d522e40727aedf7098ddf55/handoff/animator/feral-base-v1), including its final color correction. The existing crouch is also from that handoff. The walk visual reference is [McGregor's strut](https://tenor.com/view/conor-mcgregor-mcgregor-walk-strut-ufc-swagger-gif-12704364).

[Registration](registration.json) gives native dimensions, alpha bounds, anchors, scale, facing in the illustrations, and displayed holds. The floor is y820 on the 1600 × 900 stage and the art faces left in source. The walk displacement, pause lengths and low hit cue in the GIFs describe the visual mockup. Map the exact drawings to actual simulated voluntary movement and reactions without copying the mockup's movement or combat timing. The approved art was staged on the Shopfront plate from game revision d63b20bb7e53ddf19abe9febea8e0460a03be249.

Run sha256sum -c SHA256SUMS from this directory to verify the approved files.
