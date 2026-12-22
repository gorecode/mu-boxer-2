  assert.equal(RULES_IDENTITY_VERSION, 138, 'the jumping knee moves the rules identity');
  assert.equal(spriteSets.sliderJumpingKnee.count, 4, 'the registered set carries the dip copy, lift, contact and landing');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderKneeJump');