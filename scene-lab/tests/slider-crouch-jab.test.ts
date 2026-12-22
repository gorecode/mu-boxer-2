  assert.equal(RULES_IDENTITY_VERSION, 138, 'the crouching jab moves the rules identity');
  assert.equal(spriteSets.sliderCrouchJab.count, 4, 'the registered set carries the four approved cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderCrouchJab');