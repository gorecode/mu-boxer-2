import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { escapeDecision, isFormField, routeEscapeKey } from '../src/escape-route.ts';

/**
 * Issue #320: the shared Escape contract of the DEV pages and the scene
 * viewer. The panel wins over everything, then the page's real inner layer,
 * a field keeps its own Escape, and only the bare top level opens the panel.
 */

describe('escapeDecision priority', () => {
  it('the open panel takes the Escape before any layer or field', () => {
    assert.equal(escapeDecision({ panelOpen: true, layerOpen: true, inField: true }), 'close-panel');
    assert.equal(escapeDecision({ panelOpen: true, layerOpen: false, inField: false }), 'close-panel');
  });

  it('the open inner layer takes the Escape before the top level', () => {
    assert.equal(escapeDecision({ panelOpen: false, layerOpen: true, inField: false }), 'close-layer');
    assert.equal(escapeDecision({ panelOpen: false, layerOpen: true, inField: true }), 'close-layer');
  });

  it('a field or submode keeps its Escape: the page must not react', () => {
    assert.equal(escapeDecision({ panelOpen: false, layerOpen: false, inField: true }), 'ignore');
  });

  it('the bare top level only shows the return actions', () => {
    assert.equal(escapeDecision({ panelOpen: false, layerOpen: false, inField: false }), 'open-panel');
  });
});

describe('routeEscapeKey', () => {
  const calls = (): { open: number; closePanel: number; closeLayer: number } => ({ open: 0, closePanel: 0, closeLayer: 0 });
  const routed = (route: { panelOpen: boolean; layerOpen: boolean; repeat?: boolean }, effect: ReturnType<typeof calls>): boolean =>
    routeEscapeKey(null, {
      ...route,
      openPanel: () => effect.open++, closePanel: () => effect.closePanel++, closeLayer: () => effect.closeLayer++,
    });

  it('consumes the press and calls exactly one side effect', () => {
    const effect = calls();
    assert.equal(routeEscapeKey(null, {
      panelOpen: false, layerOpen: true,
      openPanel: () => effect.open++, closePanel: () => effect.closePanel++, closeLayer: () => effect.closeLayer++,
    }), true);
    assert.deepEqual(effect, { open: 0, closePanel: 0, closeLayer: 1 });
  });

  it('never navigates by itself: the panel is the only action Escape takes', () => {
    const effect = calls();
    assert.equal(routeEscapeKey(null, {
      panelOpen: false, layerOpen: false,
      openPanel: () => effect.open++, closePanel: () => effect.closePanel++, closeLayer: () => effect.closeLayer++,
    }), true);
    assert.deepEqual(effect, { open: 1, closePanel: 0, closeLayer: 0 });
  });

  it('leaves the press to the field when the target lives in one', () => {
    const effect = calls();
    const inSelect = { closest: () => ({ matches: () => true }) } as unknown as EventTarget;
    assert.equal(isFormField(inSelect), true);
    assert.equal(routeEscapeKey(inSelect, {
      panelOpen: false, layerOpen: false,
      openPanel: () => effect.open++, closePanel: () => effect.closePanel++, closeLayer: () => effect.closeLayer++,
    }), false);
    assert.deepEqual(effect, { open: 0, closePanel: 0, closeLayer: 0 });
    assert.equal(isFormField(null), false);
    assert.equal(isFormField({} as EventTarget), false);
  });

  it('a held key (issue #351): an autorepeat opens, closes and jumps nothing in any state', () => {
    for (const panelOpen of [false, true]) {
      for (const layerOpen of [false, true]) {
        const effect = calls();
        assert.equal(routed({ panelOpen, layerOpen, repeat: true }, effect), false);
        assert.deepEqual(effect, { open: 0, closePanel: 0, closeLayer: 0 });
      }
    }
  });

  it('one fresh press after the release still acts: the repeat flag does not latch', () => {
    const effect = calls();
    assert.equal(routed({ panelOpen: true, layerOpen: false, repeat: true }, effect), false);
    assert.deepEqual(effect, { open: 0, closePanel: 0, closeLayer: 0 });
    assert.equal(routed({ panelOpen: true, layerOpen: false }, effect), true);
    assert.deepEqual(effect, { open: 0, closePanel: 1, closeLayer: 0 });
  });
});
