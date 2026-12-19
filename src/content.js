import { ReelPlayer } from './player.js';
import { findPlayback, findStoryGate, playbackRoute, reelControl } from './facebook.js';

let player;
let pending;
let edgeVideo;

function positionLauncher(reel) {
  if (reel?.kind === 'reel' && !player.active) {
    const arrow = reelControl(reel, 'previous') ?? reelControl(reel, 'next');
    if (arrow?.checkVisibility({ visibilityProperty: true })) {
      const { left, right, width } = arrow.getBoundingClientRect();
      // Facebook moves the reel navigation inward when the side panel takes up space.
      if (width > 0 && left >= reel.wrapper.getBoundingClientRect().right && innerWidth - right > width) {
        player.host.style.setProperty('--reel-launch-center', `${(left + right) / 2}px`);
        return;
      }
    }
  }
  player.host.style.removeProperty('--reel-launch-center');
}

function refresh() {
  pending = undefined;
  const kind = playbackRoute(location);
  const gate = kind === 'story' ? findStoryGate() : null;
  const reel = kind && !gate ? findPlayback(kind) : null;
  const video = reel?.kind === 'reel' ? reel.video : undefined;
  if (edgeVideo !== video) {
    edgeVideo?.removeAttribute('data-voltura-reel-edge');
    edgeVideo = video;
    edgeVideo?.setAttribute('data-voltura-reel-edge', '');
  }
  if (!kind) {
    player?.destroy();
    player = undefined;
    return;
  }
  if (gate || reel) player ??= new ReelPlayer(schedule);
  if (player) positionLauncher(reel);
  if (gate) player.showStoryGate(gate);
  else if (reel) player.update(reel);
  else player?.waitForPlayback();
}

function schedule() {
  if (pending === undefined) pending = setTimeout(refresh, 70);
}

const observer = new MutationObserver((records) => {
  if (
    (player || playbackRoute(location)) &&
    records.some((record) => {
      if (record.type === 'characterData') {
        const control = record.target.parentElement?.closest(
          'button, [role="button"], a[href], [role="link"]',
        );
        return player?.active && control && player.reel.card.contains(control);
      }
      return record.target.localName !== 'voltura-reel-player';
    })
  )
    schedule();
});
observer.observe(document.documentElement, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['src', 'srcset', 'loop', 'disabled', 'aria-disabled', 'aria-expanded', 'aria-pressed', 'aria-label'],
});
navigation.addEventListener('currententrychange', schedule);
window.addEventListener('resize', schedule);
document.addEventListener('transitionend', (event) => {
  if (player && !player.active && playbackRoute(location) === 'reel' &&
      /^(width|flex-basis|left|right|transform)$/.test(event.propertyName)) schedule();
}, true);
document.addEventListener('scroll', schedule, { capture: true, passive: true });
document.addEventListener('loadedmetadata', schedule, true);
document.addEventListener('load', (event) => {
  if (event.target.localName === 'img' && playbackRoute(location) === 'story') schedule();
}, true);
schedule();
