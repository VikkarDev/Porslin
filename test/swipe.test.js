import assert from 'node:assert/strict';
import { test } from 'node:test';
import { swipe } from '../public/js/swipe.js';

globalThis.window = { innerWidth: 375 };

// Moves a finger from one point to another. Returns what was called and where the element ended up.
function finger(from, to, { type = 'touch', only, end = 'pointerup' } = {}) {
  const element = Object.assign(new EventTarget(), { style: {}, classList: { add() {}, remove() {} }, setPointerCapture() {}, closest: () => null });
  const called = [];
  const ways = { left: () => called.push('left'), right: () => called.push('right') };
  swipe(element, only ? { [only]: ways[only] } : ways);
  const send = (name, [clientX, clientY]) =>
    element.dispatchEvent(Object.assign(new Event(name), { clientX, clientY, pointerType: type, isPrimary: true, pointerId: 1 }));
  send('pointerdown', from);
  for (const part of [0.2, 0.6, 1]) send('pointermove', from.map((start, n) => start + (to[n] - start) * part));
  send(end, to);
  return [called.join(), element.style.transform ?? ''];
}

test('a long sideways swipe counts, and the page decides when it goes back', () => {
  assert.deepEqual(finger([300, 100], [150, 110]), ['left', 'translateX(-150px)']);
  assert.deepEqual(finger([100, 100], [250, 90]), ['right', 'translateX(150px)']);
});

test('short swipes, scrolling, the edges, a mouse and ways that aren’t allowed do nothing', () => {
  for (const nothing of [
    finger([300, 100], [240, 100]),
    finger([300, 100], [180, 400]),
    finger([5, 100], [200, 100]),
    finger([370, 100], [200, 100]),
    finger([300, 100], [100, 100], { type: 'mouse' }),
    finger([100, 100], [300, 100], { only: 'left' }),
    finger([300, 100], [100, 100], { end: 'pointercancel' }),
  ]) assert.deepEqual(nothing, ['', '']);
});
