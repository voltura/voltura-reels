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

test('fullscreen title fades and returns with zoom unless the eye hides it', {
  skip: !chrome && 'Set CHROME_PATH to run the browser test',
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'reel-overlay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  await build({
    entryPoints: ['src/player.js'], bundle: true, outfile: join(dir, 'player.js'), globalName: 'bundle',
    loader: { '.css': 'text', '.html': 'text', '.png': 'dataurl' },
  });
  const page = join(dir, 'index.html');
  writeFileSync(page, `<!doctype html><body><script src="player.js"></script><script>
    chrome.storage = { local: { get: async () => ({}) }, onChanged: { addListener() {} } };
    const player = new bundle.ReelPlayer(() => {}, {
      metadata: () => ({ caption: { text: 'Example title', links: [] } }),
      control() {}, liked() {}, likeCount() {},
    });
    player.stage.hidden = false;
    player.active = true;
    player.reel = { kind: 'video' };
    player.renderOverlay();

    const states = {};
    const move = () => player.viewport.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    const visible = el => el.checkVisibility({ checkOpacity: true });
    function record(phase) {
      // Complete CSS transitions independently of Chrome's virtual timer clock.
      for (const animation of player.ui.getAnimations()) animation.finish();
      const title = player.get('caption');
      states[phase] = { title: visible(title), zoom: visible(player.get('zoom-in')) };
    }
    move();
    record('initial');
    setTimeout(() => {
      record('idle');
      states.idle.pointerEvents = getComputedStyle(player.get('caption')).pointerEvents;
      move();
      record('moved');
      player.get('overlay').click();
      move();
      record('manuallyHidden');
      player.get('overlay').click();
      record('restored');
      document.body.textContent = JSON.stringify(states);
    }, 2000);
  </script>`);
  const html = execFileSync(chrome, [
    '--headless', '--disable-extensions', '--no-first-run', '--user-data-dir=' + join(dir, 'profile'),
    '--virtual-time-budget=2500', '--dump-dom', pathToFileURL(page).href,
  ], { encoding: 'utf8', windowsHide: true, timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
  const result = html.match(/<body>(\{.*\})<\/body>/);
  assert.ok(result, 'Chrome did not finish the fullscreen overlay scenario');
  const shown = { title: true, zoom: true };
  assert.deepEqual(JSON.parse(result[1]), {
    initial: shown,
    idle: { title: false, zoom: false, pointerEvents: 'none' },
    moved: shown,
    manuallyHidden: { title: false, zoom: true },
    restored: shown,
  });
});
