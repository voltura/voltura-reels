import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/player.js'],
  bundle: true,
  format: 'esm',
  write: false,
  loader: { '.css': 'text', '.html': 'text', '.png': 'dataurl' },
});
const { ReelPlayer } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

function fixture(t, isYouTube) {
  class Control {
    constructor(selectors, storyAction) {
      this.selectors = selectors;
      this.storyAction = storyAction;
    }
    matches(selectors) {
      return selectors.split(',').some((selector) => this.selectors.includes(selector));
    }
    closest(selector) {
      return selector === '[data-voltura-story-action]' && this.storyAction ? this : null;
    }
    getAttribute(name) {
      if (name === 'data-voltura-story-action') return this.storyAction;
    }
  }
  const window = new EventTarget();
  const stage = { classList: { remove() {} } };
  const player = Object.assign(Object.create(ReelPlayer.prototype), {
    active: true,
    isYouTube,
    stage,
    ui: { activeElement: null },
    listeners: new AbortController(),
    togglePlay: t.mock.fn(),
    reveal() {},
  });
  Object.assign(globalThis, { window, Element: Control });
  t.after(() => {
    player.listeners.abort();
    delete globalThis.window;
    delete globalThis.Element;
  });
  player.connectKeys();
  const hostKeys = [];
  for (const type of ['keydown', 'keypress', 'keyup']) {
    window.addEventListener(type, (event) => {
      if (event.key === ' ') hostKeys.push(type);
    });
  }
  const dispatch = (type, options = {}, target = player.ui.activeElement) => {
    const event = new Event(type, { cancelable: true });
    Object.defineProperty(event, 'target', { value: target });
    Object.assign(event, {
      key: ' ',
      composedPath: () => target === player.ui.activeElement ? [target, stage] : [target],
      ...options,
    });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const space = () => ['keydown', 'keypress', 'keyup'].map((type) => dispatch(type));
  return { Control, player, hostKeys, dispatch, space };
}

for (const [platform, isYouTube] of [['Facebook', false], ['YouTube', true]]) {
  test(`${platform} Space plays after pointer interaction and activates controls after Tab`, (t) => {
    const { Control, player, hostKeys, dispatch, space } = fixture(t, isYouTube);
    player.ui.activeElement = new Control(['button']);
    // The active element can be a different button, such as a rate option focused by a menu.
    dispatch('pointerdown', { button: 0 });
    player.ui.activeElement = new Control(['button']);
    assert.equal(dispatch('keydown'), true);
    assert.equal(dispatch('keydown', { repeat: true }), true);
    assert.equal(dispatch('keypress'), true);
    assert.equal(dispatch('keyup'), true);
    assert.equal(player.togglePlay.mock.callCount(), 1);
    assert.deepEqual(hostKeys, []);

    dispatch('keydown', { key: 'Tab' });
    assert.deepEqual(space(), [false, false, false]);
    assert.equal(player.togglePlay.mock.callCount(), 1);
    assert.deepEqual(hostKeys, isYouTube ? [] : ['keydown', 'keypress', 'keyup']);
  });
}

test('Space respects host text fields and recognizes pointer-focused ranges and Story reactions', (t) => {
  const { Control, player, dispatch, space } = fixture(t, false);
  const input = new Control(['input']);
  assert.equal(dispatch('keydown', {}, input), false);
  assert.equal(player.togglePlay.mock.callCount(), 0);

  player.ui.activeElement = new Control(['input', 'input[type="range"]']);
  dispatch('pointerdown', { button: 0 });
  assert.deepEqual(space(), [true, true, true]);

  player.ui.activeElement = null;
  const reaction = new Control(['button'], 'reaction');
  dispatch('keydown', { key: 'Tab' }, reaction);
  assert.equal(dispatch('keydown', {}, reaction), false);
  dispatch('pointerdown', { button: 0 }, reaction);
  assert.equal(dispatch('keydown', {}, reaction), true);
  assert.equal(dispatch('keyup', {}, reaction), true);
  assert.equal(player.togglePlay.mock.callCount(), 2);
});
