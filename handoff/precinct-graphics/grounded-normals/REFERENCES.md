# Officer grounded normals, motion review

The target roster was the five grounded single attacks absent from the Officer descriptor at `51157fb6c8bd62b29fed01706a69e8ff3db67b00`. The two baton launchers were already in #674 and #675. The set follows the existing ground attack guide.

- ACCAD Male 2 Martial Arts Kicks is recorded human performance data at 120 Hz. I inspected a side projection of the C3D marker tracks for `G3 - front kick` (frames 63–161), `G17 - push kick left` (271–418), and `G18 - push kick right` (45–187). A folded key, distinct extension, and retraction each read independently. The balance changes in the recorded performer informed the silhouette, while game timing and foothold registration come from the character. [Ohio State ACCAD](https://accad.osu.edu/research/motion-lab/mocap-system-and-data)
- The digitized Stryker cels in MK3 add a game comparison for the low profiles. I decoded `Crouch LP` (4 frames), `LK` (10), `HK` (12), `Crouch LK` (4), and `Back LK` (8). The low punch keeps its height, the low kick separates the two boots, and the sweep has a distinct drop and silhouette. The new drawings preserve the Officer’s own design. [MKWarehouse MK3 Sprite Viewer](https://www.mortalkombatwarehouse.com/mk3/spriteviewer/)

ImageGen used the existing Officer standing and crouching sprites as art masters. See [prompts](prompts.txt) and [registration](registration.json). The only reused art in the handoff is the Officer’s established idle and crouch. No reference game pixels are in the new frames.
