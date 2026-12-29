// Cooking mode, one step at a time
import { amountText, ingredientsIn, minutesIn } from './ingredients.js';
import { keyFor } from './offline.js';
import { fill, h, icon, keepScreenOn, language, leaveTo, say, t } from './page.js';
import { swipe } from './swipe.js';

const CLOCK = 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18';
const SIZES = [2.4, 2.1, 1.8, 1.5];

// Kept on the device, so a phone that reloads the app doesn't lose the step or the timers
const KEPT = 6 * 60 * 60 * 1000;
let owner;
let places = {};
let timers = [];

function load() {
  if (owner === keyFor('steps')) return;
  owner = keyFor('steps');
  const kept = JSON.parse(localStorage.getItem(owner) ?? '{}');
  places = Object.fromEntries(Object.entries(kept.places ?? {}).filter(([, { at }]) => Date.now() - at < KEPT));
  timers = (kept.timers ?? []).filter(({ end }) => Date.now() - end < KEPT);
}
const save = () => owner && localStorage.setItem(owner, JSON.stringify({ places, timers }));

let clock;
let ringing;
let beeping;
let sound;
let showTimers = () => {};

// On every page, so the time can't pass unnoticed in the shopping list
export const alarm = h('button', { class: 'alarm', hidden: true });
alarm.onclick = () => {
  stopBeeping();
  alarm.hidden = true;
  timers = timers.filter((timer) => timer !== ringing);
  ringing = undefined;
  save();
  run();
};

export function stopTimers() {
  owner = undefined;
  timers = [];
  alarm.onclick();
}

function run() {
  clearInterval(clock);
  if (timers.length) clock = setInterval(check, 250);
  check();
}

function check() {
  if (!ringing) {
    ringing = timers.find(({ end }) => end <= Date.now());
    if (ringing) ring(ringing);
  }
  showTimers();
}

function ring({ name, step }) {
  alarm.replaceChildren(h('span', { role: 'alert' }, fill(t.timeUp, { name, n: step + 1 })), h('strong', {}, t.stop));
  alarm.hidden = false;
  const until = Date.now() + 60_000;
  playOnSilent(true);
  beep();
  beeping = setInterval(() => (Date.now() < until ? beep() : stopBeeping()), 1500);
}

function stopBeeping() {
  clearInterval(beeping);
  playOnSilent(false);
}

// For iPhones, which can't vibrate either. It pauses music, so only while ringing.
function playOnSilent(on) {
  if (navigator.audioSession) navigator.audioSession.type = on ? 'playback' : 'auto';
}

function beep() {
  navigator.vibrate?.([300, 150, 300]);
  if (sound?.state !== 'running') {
    sound?.resume();
    return;
  }
  for (const start of [sound.currentTime, sound.currentTime + 0.3]) {
    const tone = sound.createOscillator();
    const volume = sound.createGain();
    tone.frequency.value = 1320;
    volume.gain.setValueAtTime(0.6, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
    tone.connect(volume).connect(sound.destination);
    tone.start(start);
    tone.stop(start + 0.5);
  }
}

// Browsers only allow sound after a tap
function allowSound() {
  if (!timers.length) return;
  sound ??= new AudioContext();
  sound.resume();
}

function timeLeft(end) {
  const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000));
  const two = (number) => String(number).padStart(2, '0');
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`;
}

export function cookingPage(main, recipe, steps, ingredients, times) {
  document.title = `${recipe.title} – Porslin`;
  load();
  const place = `${recipe.id} ${recipe.version}`;
  let step = Math.min(places[place]?.step ?? 0, steps.length - 1);
  let all = false;

  const text = h('p', { 'aria-live': 'polite' });
  const list = h('ul');
  const page = h('div', { class: 'step' }, text, list);
  const progress = h('div', { class: 'progress', role: 'img' }, steps.map(() => h('span')));
  const pills = h('div', { class: 'timers' });
  const everything = h('button', { onclick: () => show(step, !all) }, t.ingredients);
  const back = h('button', { 'aria-label': t.previous, onclick: () => show(step - 1) }, h('span', { class: 'back' }));
  const next = h('button', { class: 'main', onclick: forward });
  const move = h('div', { class: 'move' }, back, next);

  // For times the recipe doesn't mention
  let own = 10;
  const ownText = h('span', { 'aria-live': 'polite' });
  const setOwn = (minutes) => {
    own = Math.min(180, Math.max(1, minutes));
    ownText.textContent = fill(t.minutes, { n: own });
  };
  setOwn(own);
  const pick = h(
    'div',
    { class: 'pick', hidden: true },
    h('button', { class: 'round', 'aria-label': t.fewerMinutes, onclick: () => setOwn(own - (own <= 15 ? 1 : own <= 60 ? 5 : 15)) }, '−'),
    ownText,
    h('button', { class: 'round', 'aria-label': t.moreMinutes, onclick: () => setOwn(own + (own < 15 ? 1 : own < 60 ? 5 : 15)) }, '+'),
    h(
      'button',
      {
        class: 'main',
        onclick() {
          start(own);
          pickButton.focus();
        },
      },
      t.start,
    ),
  );
  const pickButton = h('button', { class: 'own', 'aria-label': t.setTimer, onclick: () => showPick(pick.hidden) }, icon(CLOCK));
  function showPick(open) {
    pick.hidden = !open;
    move.hidden = open;
    pickButton.setAttribute('aria-expanded', open);
  }

  function forward() {
    if (all) show(step);
    else if (step < steps.length - 1) show(step + 1);
    else {
      delete places[place];
      save();
      leaveTo(`recipes/${recipe.id}`);
    }
  }

  function show(newStep, showAll = false) {
    step = newStep;
    all = showAll;
    showPick(false);
    places[place] = { step, at: Date.now() };
    save();
    text.textContent = all ? t.ingredients : steps[step];
    list.replaceChildren(
      ...(all ? ingredients : ingredientsIn(steps[step], ingredients)).map((one) =>
        h('li', {}, h('strong', {}, amountText(one, times, language)), ' ', one.name),
      ),
    );
    progress.setAttribute('aria-label', fill(t.stepOf, { n: step + 1, all: steps.length }));
    [...progress.children].forEach((part, n) => part.classList.toggle('past', n <= step));
    everything.setAttribute('aria-pressed', all);
    back.hidden = all;
    back.disabled = step === 0;
    next.textContent = all ? fill(t.backToStep, { n: step + 1 }) : step < steps.length - 1 ? t.next : t.finished;
    page.scrollTop = 0;
    fit();
    showTimers();
  }

  // The biggest text that fits
  function fit() {
    for (const size of SIZES) {
      page.style.fontSize = `${size}rem`;
      if (page.scrollHeight <= page.clientHeight) break;
    }
  }

  const start = (minutes) => {
    timers.push({ place, step, name: recipe.title, end: Date.now() + minutes * 60_000 });
    save();
    showPick(false);
    run();
  };
  const stop = (timer) => {
    timers = timers.filter((other) => other !== timer);
    save();
    run();
    say(t.timerStopped, () => {
      timers.push(timer);
      save();
      run();
    });
  };

  let drawn;
  let running = [];
  showTimers = () => {
    const now = JSON.stringify([step, timers]);
    if (now !== drawn) {
      drawn = now;
      const focused = pills.contains(document.activeElement) && document.activeElement;
      const minutes = minutesIn(steps[step]);
      const started = timers.some((timer) => timer.place === place && timer.step === step);
      running = [...timers]
        .sort((a, b) => a.end - b.end)
        .slice(0, 2)
        .map((timer) => ({ ...timer, left: h('span'), stop: () => stop(timer) }));
      pills.replaceChildren(
        ...(minutes && !started
          ? [h('button', { 'aria-label': fill(t.startTimer, { n: minutes }), onclick: () => start(minutes) }, icon(CLOCK), fill(t.minutes, { n: minutes }))]
          : []),
        ...running.map((timer) =>
          h('button', { class: 'running', 'aria-label': fill(t.stopTimer, { n: timer.step + 1 }), onclick: timer.stop }, icon(CLOCK), timer.left),
        ),
        ...(minutes && !started ? [] : [pickButton]),
      );
      if (focused) (focused.isConnected ? focused : pills.querySelector('button')).focus();
    }
    for (const { left, end } of running) left.textContent = timeLeft(end);
  };

  main.append(
    h(
      'div',
      { class: 'cooking', onclick: allowSound },
      h(
        'div',
        { class: 'controls' },
        h('button', { class: 'round', 'aria-label': t.close, onclick: () => leaveTo(`recipes/${recipe.id}`) }, '×'),
        pills,
        everything,
      ),
      progress,
      page,
      move,
      pick,
    ),
  );
  show(step);
  run();
  // The last step doesn't close with a swipe, and going back from the ingredients is a button
  const turn = (by) => (reset) => {
    if (!all && steps[step + by]) show(step + by);
    reset();
  };
  swipe(page, { left: turn(1), right: turn(-1) });
  new ResizeObserver(fit).observe(page);
  if (navigator.wakeLock) keepScreenOn(() => true, () => say(t.screenFailed))();
}
