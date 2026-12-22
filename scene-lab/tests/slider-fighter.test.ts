  assert.equal(RULES_IDENTITY_VERSION, 138, 'the staged identity moves the rules identity');
  const d = FIGHTERS.descriptor('slider');
  assert.deepEqual(d.publication, { state: 'released' }, 'the #943 promotion releases the identity');