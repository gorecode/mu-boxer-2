  assert.equal(RULES_IDENTITY_VERSION, 138, 'the staged Grandma kit moves the rules identity again');
  assert.equal(spriteSets.grandmaNearPalm.count, 3, 'the registered set carries the reused idle, the open and the contact');
  const clip = registeredClip(GRANDMA_POSE_REGISTRATION, 'grandmaNearPalm');