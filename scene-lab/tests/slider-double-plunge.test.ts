  assert.equal(RULES_IDENTITY_VERSION, 138, 'Double Plunge moves the rules identity');
  assert.equal(spriteSets.sliderDoublePlunge.count, 4, 'the registered set carries the four approved cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderDoublePlunge');