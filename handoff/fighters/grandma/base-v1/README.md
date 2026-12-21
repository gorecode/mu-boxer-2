# Grandma base kit v1

The owner commissioned this base-state pass and delegated drawing, consistency checking and preparing the swarm tasks. This is the lead-selected art package for the base integration.

The character is based on the Grandma in the MFC queue panels. Her small square silhouette, round spectacles, beret, grey curls and patched coat carry over. The trolley remains a cutscene prop. This package contains state art for movement, defense and reactions.

- [State sheet](states-board.jpg) and [both facings](facings.jpg)
- [Idle](idle.gif), [walk and retreat](walk.gif), [crouch and guard](states.gif), [hurt, fall and down](reactions.gif)
- [Idle ×4](idle-slow.gif), [walk ×4](walk-slow.gif), [crouch and guard ×4](states-slow.gif), [reactions ×4](reactions-slow.gif)

Use the twelve transparent `poses/` source PNGs and [registration](registration.json). The independent fourth walk key replaces an earlier duplicate-looking passing key. Preview registration, pose timing and fallback transitions are visual evidence. Verify those decisions on the runtime rigs.

Face landmarks, sampled material hue, both idle sole centres, floor alignment, artwork uniqueness and normal and slow GIF decode were checked. [Preflight output](preflight.txt).
