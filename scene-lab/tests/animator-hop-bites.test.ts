  assert.equal(RULES_IDENTITY_VERSION, 138, 'the released hop bites move the rules identity past the art slice');
  for (const chain of CHAINS) {
    assert.equal(spriteSets[chain.kind].count, 4);