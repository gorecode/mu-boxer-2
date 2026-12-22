  assert.equal(RULES_IDENTITY_VERSION, 138, 'the Underfoot slide and its CPU start move the rules identity');
  assert.equal(spriteSets.sliderKneeSlide.count, 4, 'the registered set carries the four approved cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderKneeSlide');