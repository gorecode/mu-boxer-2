# Passive Story Dummy knockdown v1

The original [A-v1 art](https://github.com/gorecode/mu-boxer-2/tree/0e1b6d530ce8df272935dca058c7c80ce3af7249/handoff/story-dummy/a-v1) supplies the waiting and ordinary hit poses. This packet adds two dedicated transparent cels at the same art scale.

- `falling.png` draws a backward collapse with the knees bent and the arms loose.
- `grounded.png` draws the settled back-down pose, with the feet to the left for the left-facing source.
- `registration.json` supplies the cropped image dimensions, visible alpha bounds, source anchors and scale. The recipient mirrors around the same anchor in the opposite facing.
- `comparison.jpg`, `mirrored.jpg`, `fall.gif` and `fall-slow.gif` use the Shopfront art and original Boxer sprite. They show art and staging only. Use simulation timing, movement, hitstop and ending in the game.
- `fall-sheet.png` is the transparent source sheet, drawn with built-in ImageGen from the exact A-v1 idle and hurt. `prompt.txt` records the generation request.

Use the existing reaction, dispatch and asset registries. See the accompanying issue for browser acceptance on real knockdown and KO.
