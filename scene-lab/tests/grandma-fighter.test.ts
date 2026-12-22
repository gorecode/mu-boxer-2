  assert.equal(RULES_IDENTITY_VERSION, 138, 'the staged identity moves the rules identity');
  const d = FIGHTERS.descriptor('grandma');
  assert.deepEqual(d.publication, { state: 'staged', issue: 1020 }, 'the staged fighter names the #1020 promotion issue');