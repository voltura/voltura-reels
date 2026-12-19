import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const chrome = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));

const browser = { skip: !chrome && 'Set CHROME_PATH to run the browser test' };

async function runPlayer(t, scenario) {
  const dir = mkdtempSync(join(tmpdir(), 'reel-overlay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  await build({
    entryPoints: ['src/player.js'], bundle: true, outfile: join(dir, 'player.js'), globalName: 'bundle',
    loader: { '.css': 'text', '.html': 'text', '.png': 'dataurl' },
  });
  const page = join(dir, 'index.html');
  writeFileSync(page, `<!doctype html><body><script src="player.js"></script><script type="module">
    chrome.storage = { local: { get: async () => ({}) }, onChanged: { addListener() {} } };
    const player = new bundle.ReelPlayer(() => {}, {
      metadata: () => ({ caption: { text: 'Example title', links: [] } }),
      control() {}, liked() {}, likeCount() {},
    });
    const states = {};
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    function visible(el) {
      // Complete CSS transitions independently of Chrome's virtual timer clock.
      for (const animation of player.ui.getAnimations()) animation.finish();
      return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    }
    ${scenario}
    document.body.textContent = JSON.stringify(states);
  </script>`);
  const html = execFileSync(chrome, [
    '--headless', '--disable-extensions', '--no-first-run', '--user-data-dir=' + join(dir, 'profile'),
    '--virtual-time-budget=10000', '--dump-dom', pathToFileURL(page).href,
  ], { encoding: 'utf8', windowsHide: true, timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
  const result = html.match(/<body>(\{.*\})<\/body>/);
  assert.ok(result, 'Chrome did not finish the player scenario');
  return JSON.parse(result[1]);
}

test('fullscreen title fades and returns with zoom unless the eye hides it', browser, async (t) => {
  const states = await runPlayer(t, `
    player.stage.hidden = false;
    player.active = true;
    player.reel = { kind: 'video' };
    player.renderOverlay();

    const move = () => player.viewport.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    function record(phase) {
      states[phase] = { title: visible(player.get('caption')), zoom: visible(player.get('zoom-in')) };
    }
    move();
    record('initial');
    await wait(2000);
    record('idle');
    states.idle.pointerEvents = getComputedStyle(player.get('caption')).pointerEvents;
    move();
    record('moved');
    player.get('overlay').click();
    move();
    record('manuallyHidden');
    player.get('overlay').click();
    record('restored');
  `);
  const shown = { title: true, zoom: true };
  assert.deepEqual(states, {
    initial: shown,
    idle: { title: false, zoom: false, pointerEvents: 'none' },
    moved: shown,
    manuallyHidden: { title: false, zoom: true },
    restored: shown,
  });
});

test('idle launcher returns on movement over the video and remains keyboard accessible', browser, async (t) => {
  const states = await runPlayer(t, `
    let video = document.createElement('video');
    video.style.cssText = 'position: fixed; left: 100px; top: 80px; width: 300px; height: 200px';
    document.body.append(video);
    const refresh = () => player.update({ kind: 'video', key: location.pathname, video, wrapper: video });
    const move = (x, y) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, pointerType: 'mouse', clientX: x, clientY: y,
    }));
    refresh();
    states.initial = visible(player.launch);
    await wait(1500);
    refresh();
    await wait(1500);
    states.idle = visible(player.launch);
    states.pointerEvents = getComputedStyle(player.launch).pointerEvents;
    player.enter = () => { states.shortcut = true; };
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f' }));
    const replacement = video.cloneNode();
    video.replaceWith(replacement);
    video = replacement;
    refresh();
    move(20, 20);
    states.outside = visible(player.launch);
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    dialog.style.cssText = video.style.cssText;
    move(180, 130);
    states.overDialog = visible(player.launch);
    dialog.remove();
    move(180, 130);
    states.overVideo = visible(player.launch);
    await wait(1500);
    // Native controls can intercept pointer movement over the video.
    document.body.appendChild(document.createElement('div')).style.cssText = video.style.cssText;
    move(190, 130);
    await wait(1500);
    states.stillMoving = visible(player.launch);
    await wait(1500);
    states.idleAgain = visible(player.launch);
    player.launch.focus();
    states.focused = visible(player.launch);
  `);
  assert.deepEqual(states, {
    initial: true,
    idle: false,
    pointerEvents: 'none',
    shortcut: true,
    outside: false,
    overDialog: false,
    overVideo: true,
    stillMoving: true,
    idleAgain: false,
    focused: true,
  });
});
