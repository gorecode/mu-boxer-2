  assert.equal(RULES_IDENTITY_VERSION, 138, 'the standing scream moves the rules identity');
  assert.equal(spriteSets.sliderScream.count, 3, 'the registered set carries the three approved cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderScream');