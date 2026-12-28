// Sideways swipes with one finger, for touch screens only
const FAR = 80;
// The phone's own "back" starts at the edge
const EDGE = 20;

// The element follows the finger. `left` and `right` are called if it goes far enough,
// with a function that puts the element back. Leave one out to not allow that way.
export function swipe(element, { left, right }) {
  let start = null;
  let swiping = false;
  let far = 0;
  const { style } = element;
  // The browser still scrolls up and down, and cancels the pointer when it does
  style.touchAction = 'pan-y pinch-zoom';

  const move = (to, transition = '') => {
    far = to;
    style.transition = transition;
    style.transform = to ? `translateX(${to}px)` : '';
  };
  const stop = () => {
    start = null;
    swiping = false;
    element.classList.remove('swiping');
  };
  const cancel = () => {
    if (swiping) move(0, 'transform 0.15s');
    stop();
  };

  element.addEventListener('pointerdown', ({ pointerType, isPrimary, target, clientX: x, clientY: y }) => {
    if (pointerType !== 'touch') return;
    cancel();
    if (isPrimary && x > EDGE && x < window.innerWidth - EDGE && !target.closest('form')) start = { x, y };
  });
  element.addEventListener('pointermove', ({ pointerId, clientX, clientY }) => {
    if (!start) return;
    const x = clientX - start.x;
    if (!swiping) {
      if (Math.abs(clientY - start.y) > Math.abs(x)) start = null;
      if (!start || Math.abs(x) < 10) return;
      swiping = true;
      element.setPointerCapture(pointerId);
      element.classList.add('swiping');
    }
    move((x < 0 ? left : right) ? x : 0);
  });
  element.addEventListener('pointerup', () => {
    if (Math.abs(far) < FAR || !swiping) return cancel();
    const action = far < 0 ? left : right;
    stop();
    action(() => move(0));
  });
  element.addEventListener('pointercancel', cancel);
}
