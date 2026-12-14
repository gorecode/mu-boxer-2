import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import architecture, { classifySource } from '../eslint/architecture.ts';

const here = import.meta.dirname;
const fixtureRoot = path.join(here, 'fixtures/architecture/src');

const linter = new Linter();
const config: Linter.Config[] = [{
  files: ['**/*.ts', '**/*.tsx'],
  languageOptions: { parser: tseslint.parser, ecmaVersion: 2024, sourceType: 'module' },
  plugins: { architecture },
  rules: {
    'architecture/imports': ['error', { sourceRoot: fixtureRoot }],
    'architecture/versus-context': ['error', { sourceRoot: fixtureRoot }],
  },
}];

function lint(relativePath: string): Linter.LintMessage[] {
  const filename = path.join(fixtureRoot, relativePath);
  return linter.verify(readFileSync(filename, 'utf8'), config, { filename });
}

function messageIds(messages: Linter.LintMessage[]): string[] {
  return messages.map(message => message.messageId!).sort();
}

function messageText(messages: Linter.LintMessage[]): string {
  return messages.map(message => message.message).join('\n');
}

test('the layer map covers every current source file', () => {
  const sourceRoot = path.join(here, '..', 'src');
  const files = readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.ts') || file.endsWith('.tsx'))
    .map(file => file.split(path.sep).join('/'));
  assert.ok(files.length > 80, `expected the real source tree, got ${files.length} files`);
  for (const file of files) assert.ok(classifySource(file), `unclassified source: ${file}`);
  assert.equal(classifySource('fight/model.ts'), 'core');
  assert.equal(classifySource('fight/render.ts'), 'presentation');
  assert.equal(classifySource('audio/synth.ts'), 'shared');
  assert.equal(classifySource('game/main.tsx'), 'entry');
});

test('session orchestration and every simulation component stay in the pure core layer', () => {
  for (const file of ['session', 'state', 'types', 'context', 'fighter', 'contacts', 'player-controller', 'round', 'worker-brain', 'math',
    'combat-data', 'time', 'training-controls', 'control-input', 'legacy-input', 'sprite',
    'components/motion', 'components/action', 'components/defense', 'components/reaction', 'components/vitality']) {
    assert.equal(classifySource(`fight/${file}.ts`), 'core', file);
  }
});

test('presentation cannot import or re-export mutable simulation internals, including type-only imports', () => {
  assert.deepEqual(messageIds(lint('fight/guide.ts')), ['coreInternal', 'coreInternal']);
});

test('registered combat JSON is pure data; raw asset imports remain forbidden in core', () => {
  assert.deepEqual(lint('fight/combat-data.ts'), []);
  const filename = path.join(fixtureRoot, 'fight/combat-data.ts');
  const messages = linter.verify("import data from './combat-data.json?raw';", config, { filename });
  assert.deepEqual(messageIds(messages), ['asset']);
});

test('mixed directories require an explicit entry; uniform directories inherit a layer', () => {
  assert.equal(classifySource('camera-lab/new-lab.ts'), 'dev');
  assert.equal(classifySource('lab-common/new-helper.ts'), 'dev');
  assert.equal(classifySource('player/new-view.tsx'), 'presentation');
  assert.equal(classifySource('fight/new-module.ts'), undefined);
  assert.equal(classifySource('game/new-module.ts'), undefined);
  assert.equal(classifySource('audio/new-module.ts'), 'shared');
});

test('presentation may import core, shared and packages', () => {
  assert.deepEqual(lint('fight/render.ts'), []);
});

test('the game host cannot import the DEV fight tools', () => {
  assert.equal(classifySource('fight/training.ts'), 'dev');
  assert.equal(classifySource('fight/practice.ts'), 'dev');
  const messages = lint('fight/app.ts');
  assert.deepEqual(messageIds(messages), ['entryAsLibrary', 'layer', 'layer']);
  const text = messageText(messages);
  assert.match(text, /'fight\/training\.ts' \(dev\)/);
});

test('core cannot import or re-export presentation', () => {
  const messages = lint('fight/model.ts');
  assert.deepEqual(messageIds(messages), ['layer', 'layer']);
  const text = messageText(messages);
  assert.match(text, /Allowed targets: core/);
  assert.equal(messages.filter(message => message.message.includes("'fight/render.ts'")).length, 2);
});

test('core cannot import React or a Node built-in', () => {
  const react = lint('fight/geometry.ts');
  assert.deepEqual(messageIds(react), ['packageInCore']);
  assert.match(messageText(react), /react/);
  const node = lint('fight/training.ts');
  assert.deepEqual(messageIds(node), ['nodeBuiltin']);
  assert.match(messageText(node), /node:fs/);
});

test('core cannot use browser or runtime globals, including globalThis', () => {
  const messages = lint('fight/moves.ts');
  assert.deepEqual(messageIds(messages), ['browserGlobal', 'browserGlobal', 'browserGlobal', 'browserGlobal', 'browserGlobal']);
  const text = messageText(messages);
  for (const name of ['document', 'window', 'requestAnimationFrame', 'globalThis', 'setTimeout']) assert.match(text, new RegExp(`'${name}'`));
});

test('core cannot read the system clock or use unmanaged randomness', () => {
  const messages = lint('fight/math.ts');
  assert.deepEqual(messageIds(messages), [
    'coreClock', 'coreClock', 'coreClock', 'coreClock', 'coreClock', 'coreClock', 'coreClock',
    'coreRandom', 'coreRandom', 'coreRandom',
  ]);
  const text = messageText(messages);
  for (const operation of ['Math.random', 'Date.now', 'new Date()', 'Date()']) {
    assert.ok(text.includes(operation), `${operation} is named in the error`);
  }
  assert.match(text, /Pass time explicitly/);
  assert.match(text, /seeded value or an explicit random source/);
});

test('core clock and randomness rule allows explicit dates, pure Math and shadowed locals', () => {
  assert.deepEqual(lint('fight/time.ts'), []);
});

test('inline type imports obey the same boundaries as runtime imports', () => {
  const presentation = lint('fight/camera.ts');
  assert.deepEqual(messageIds(presentation), ['coreInternal', 'coreInternal']);
  assert.match(messageText(presentation), /fight\/context\.ts/);
  assert.match(messageText(presentation), /fight\/components\/action\.ts/);
  const core = lint('fight/lesson-guide.ts');
  assert.deepEqual(messageIds(core), ['layer']);
  assert.match(messageText(core), /fight\/render\.ts/);
});

test('core checks literal and non-literal dynamic imports', () => {
  const messages = lint('fight/commands.ts');
  assert.deepEqual(messageIds(messages), ['dynamicUnresolved', 'layer']);
  assert.match(messageText(messages), /fight\/render\.ts/);
});

test('an unknown target and an unknown file are lint errors', () => {
  const target = lint('fight/snapshot.ts');
  assert.deepEqual(messageIds(target), ['unknownTarget']);
  assert.match(messageText(target), /fight\/unknown\.ts/);
  const file = lint('fight/unknown.ts');
  assert.deepEqual(messageIds(file), ['unknownFile']);
  assert.match(messageText(file), /fight\/unknown\.ts/);
});

test('entry modules cannot be imported as a library', () => {
  const messages = lint('game/flow.ts');
  assert.deepEqual(messageIds(messages), ['entryAsLibrary']);
  assert.match(messageText(messages), /game\/main\.tsx/);
});

test('production cannot import tests', () => {
  const messages = lint('game/app.tsx');
  assert.deepEqual(messageIds(messages), ['layer']);
  assert.match(messageText(messages), /tests\/gamepad-helpers\.ts/);
});

test('internal versus calls must present their resolved matchup context (#715)', () => {
  const messages = lint('game/versus-match.ts');
  assert.deepEqual(messageIds(messages), ['context', 'context']);
  const text = messageText(messages);
  assert.match(text, /'reduceVersusMatch' is missing 1/);
  assert.match(text, /'createVersusMatch' is missing 1/);
  assert.match(text, /resolved matchup the live match owns/);
});

test('presentation cannot import DEV modules or page entries', () => {
  const messages = lint('fight/app.ts');
  assert.deepEqual(messageIds(messages), ['entryAsLibrary', 'layer', 'layer']);
  const text = messageText(messages);
  assert.match(text, /camera-lab\/camera\.ts/);
  assert.match(text, /camera-lab\/main\.ts/);
});

test('production cannot import the perf harness', () => {
  const messages = lint('fight/history.ts');
  assert.deepEqual(messageIds(messages), ['layer']);
  assert.match(messageText(messages), /\(perf\)/);
});

test('extensionless and /src/ spellings do not bypass the boundary', () => {
  const extensionless = lint('fight/lessons.ts');
  assert.deepEqual(messageIds(extensionless), ['layer']);
  assert.match(messageText(extensionless), /fight\/render\.ts/);
  const absolute = lint('fight/boxer-animation.ts');
  assert.deepEqual(messageIds(absolute), ['layer']);
  assert.match(messageText(absolute), /src\/fight\/render\.ts/);
});

test('CSS assets are allowed in presentation and rejected in core', () => {
  assert.deepEqual(lint('game/fight-screen.tsx'), []);
  const messages = lint('fight/result.ts');
  assert.deepEqual(messageIds(messages), ['asset']);
  assert.match(messageText(messages), /style\.css/);
});

test('shared helpers may import core but are not core dependencies', () => {
  assert.deepEqual(lint('audio/synth.ts'), []);
  const messages = lint('game/route.ts');
  assert.deepEqual(messageIds(messages), ['layer']);
  assert.match(messageText(messages), /\(shared\)/);
});

test('DEV tools may import presentation, core, shared and the perf harness', () => {
  assert.deepEqual(lint('lighting-lab/lab.ts'), []);
  assert.deepEqual(lint('animation-viewer/player.ts'), []);
});

test('node tools may use built-ins and computed dynamic imports', () => {
  assert.deepEqual(lint('node-tool/render-ab-wav.ts'), []);
});

test('an unregistered source outside src is rejected', () => {
  const messages = lint('fight/sprite.ts');
  assert.deepEqual(messageIds(messages), ['externalSource']);
  assert.match(messageText(messages), /docs\/architecture-fixture\.ts/);
});
