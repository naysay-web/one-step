/* ─────────────────────────────────────────
   One Step — Coach
   Nudges you to walk, stretch, breathe, go outside, and read.

   • Runs on the phone. It picks a nudge from the time, what you've logged today, and your
     last check-ins. Nothing is sent anywhere.
   • One nudge at a time. Missed ones never pile up.
   • A web page can't ring when it's closed, so the alerts go in the phone's own calendar (.ics).

   Loaded before app.js; uses its helpers ($, state, commit…) only once the app is running.
   ───────────────────────────────────────── */
'use strict';

const HABITS = {
  breathe: { name: 'Breathe', ing: 'Breathing', min: 2, times: ['09:00', '14:00'], how: 'In for 4, out for 6.',
    say: ['Take two quiet minutes.', 'Drop your shoulders. Slow breaths.', 'Pause before the next thing.'] },
  walk: { name: 'Walk', ing: 'Walking', min: 10, times: ['10:30', '15:30'], how: 'Any pace counts.',
    say: ['Time for a short walk.', 'Up you get. Ten minutes is plenty.', 'Walk somewhere, then walk back.'] },
  outside: { name: 'Go outside', ing: 'Outside', min: 10, times: ['12:30'], how: 'Leave your phone in your pocket.',
    say: ['Get some daylight.', 'Step outside for fresh air.', 'Go look at the sky for a bit.'] },
  stretch: { name: 'Stretch', ing: 'Stretching', min: 5, times: ['17:00'], how: 'Neck, shoulders, hips, legs.',
    say: ['Been sitting? Stretch it out.', 'Loosen up for five.', 'Stand up and reach high.'] },
  read: { name: 'Read', ing: 'Reading', min: 15, times: ['20:30'], how: 'A real book, if you have one.',
    say: ['A few pages before bed?', 'Swap the scroll for a book.', 'Sit down with something good.'] },
};
const PAUSES = { breathe: 'Breathe', outside: 'Outside', read: 'Read' }; // logged as kind "pause"
const TIMER_KEY = 'one-step.timer';
const MAX_TIMES = 4;

/* ===== Settings and what's done ===== */
const isTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || '');
function habitSet(id) {
  const h = HABITS[id], x = state.settings.coach?.[id] || {};
  return { on: x.on ?? true, min: x.min > 0 ? x.min : h.min, times: Array.isArray(x.times) ? x.times.filter(isTime) : h.times };
}
function setHabit(id, change) {
  state.settings.coach = { ...state.settings.coach, [id]: { ...habitSet(id), ...change } };
}
function habitCount(id) {
  const match = {
    walk: (e) => e.kind === 'activity' && ['walk', 'run', 'cycle', 'sport'].includes(e.type),
    stretch: (e) => e.kind === 'activity' && e.type === 'mobility',
  }[id] || ((e) => e.kind === 'pause' && e.type === id);
  return (byDate.get(today()) || []).filter(match).length;
}

/* ===== Picking the nudge ===== */
// Minutes since your day began, so "New day starts at 3 AM" works.
const dayMin = (hm) => { const [h, m] = hm.split(':').map(Number); return (h * 60 + m - DAY_START * 60 + 1440) % 1440; };
const coachDay = () => (state.coachDay?.date === today() ? state.coachDay : { date: today(), skip: [], later: {} });

function pickNudge(now = dayMin(nowTime())) {
  const cd = coachDay(), f = recentFeel(), due = [], next = [];
  for (const id of Object.keys(HABITS)) {
    const s = habitSet(id);
    if (!s.on) continue;
    const done = habitCount(id);
    s.times.slice().sort((a, b) => dayMin(a) - dayMin(b)).forEach((time, i) => {
      const slot = `${id}@${time}`;
      if (i < done || cd.skip.includes(slot)) return;
      const at = Math.max(dayMin(time), cd.later[slot] ?? 0);
      (at <= now ? due : next).push({ id, slot, at, time, min: s.min });
    });
  }
  // How you've felt lately moves the helpful ones up (worth 2 hours of being newer).
  const why = (id) => {
    if (f.soreness != null && f.soreness >= 3 && id === 'stretch') return 'You’ve been sore. Go gently.';
    if (f.mood != null && f.mood <= 2.5 && (id === 'outside' || id === 'breathe')) return 'You’ve felt down. This can help.';
    if (f.energy != null && f.energy <= 2.5 && (id === 'walk' || id === 'outside')) return 'Low energy lately? This can wake you up.';
    return '';
  };
  const score = (x) => x.at + (why(x.id) ? 120 : 0);
  due.sort((a, b) => score(b) - score(a));
  next.sort((a, b) => a.at - b.at);
  const top = due[0];
  if (top) {
    const say = HABITS[top.id].say;
    top.say = say[(Number(today().slice(8)) + dayMin(top.time)) % say.length];
    top.why = why(top.id) || HABITS[top.id].how;
  }
  return { due: top || null, next: next[0] || null };
}

/* ===== Timer: survives closing the app ===== */
let timer = null, ticker = null, wakeLock = null;
const timerLeft = () => Math.max(0, Math.ceil((timer.start + timer.min * 60e3 - Date.now()) / 1000));
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function startTimer(id) {
  timer = { id, min: habitSet(id).min, start: Date.now(), date: today(), time: nowTime() };
  try { localStorage.setItem(TIMER_KEY, JSON.stringify(timer)); } catch (_) {}
  // Keep the screen on for breathing, since you follow along with it
  if (id === 'breathe') navigator.wakeLock?.request('screen').then((w) => { if (timer) wakeLock = w; else w.release(); }).catch(() => {});
  runTicker();
  openTimer();
  renderCoach();
}
function runTicker() { clearInterval(ticker); ticker = setInterval(tickTimer, 250); }
function clearTimer() {
  timer = null;
  clearInterval(ticker);
  wakeLock?.release().catch(() => {}); wakeLock = null;
  try { localStorage.removeItem(TIMER_KEY); } catch (_) {}
  if ($('#timer')) closeSheet();
}
function finishTimer() {
  const { id, min, start, date, time } = timer;
  const minutes = clamp(Math.round((Date.now() - start) / 60e3), 1, min);
  clearTimer();
  const entry = PAUSES[id] ? { kind: 'pause', type: id, minutes } : { kind: 'activity', type: id === 'walk' ? 'walk' : 'mobility', minutes, intensity: 1, km: null };
  navigator.vibrate?.(200);
  commit(() => state.entries.push({ id: uid(), date, time, ...entry }), `${HABITS[id].name}: done!`);
}
function tickTimer() {
  if (!timer) return;
  const left = timerLeft();
  if (!left) { finishTimer(); return; }
  $$('[data-clock]').forEach((el) => { el.textContent = clock(left); });
  const orb = $('#orb');
  if (orb && timer.id === 'breathe') {
    const breathIn = ((Date.now() - timer.start) / 1000) % 10 < 4;
    orb.classList.toggle('in', breathIn);
    $('b', orb).textContent = breathIn ? 'Breathe in' : 'Breathe out';
  }
}
function openTimer() {
  const h = HABITS[timer.id], breathe = timer.id === 'breathe';
  $('#sheet-body').innerHTML = `<div class="sheet-head"><h2 id="sheet-title">${h.name}</h2><button class="close" data-close aria-label="Close, keep the timer going">×</button></div>
    <div id="timer"><div class="orb ${breathe ? 'breathe' : ''}" id="orb">${breathe ? '<b></b>' : '<b data-clock></b>'}</div>
      <p class="caption">${breathe ? '<span data-clock></span> left · ' : ''}${h.how}</p>
      <button class="primary" data-coach="finish">I’m done</button>
      <button class="secondary" data-coach="cancel">Cancel</button></div>`;
  $('#sheet').classList.remove('hidden');
  document.body.classList.add('locked');
  tickTimer();
}

/* ===== Today card ===== */
function renderCoach() {
  const el = $('#coach'), anyOn = Object.keys(HABITS).some((id) => habitSet(id).on);
  el.classList.toggle('hidden', day !== today() || (!anyOn && !timer));
  const { due, next } = pickNudge();
  let html;
  if (timer) {
    html = `<h2>${HABITS[timer.id].ing}</h2><p class="caption"><span data-clock>${clock(timerLeft())}</span> left</p>
      <div class="coach-btns"><button class="go-btn" data-coach="open">Open</button><button data-coach="finish">I’m done</button></div>`;
  } else if (due) {
    html = `<h2>${due.say}</h2><p class="caption">${due.why}</p>
      <div class="coach-btns"><button class="go-btn" data-coach="start" data-habit="${due.id}">${HABITS[due.id].name} · ${due.min} min</button>
      <button data-coach="later" data-slot="${due.slot}">In 30 min</button><button data-coach="skip" data-slot="${due.slot}">Skip</button></div>`;
  } else {
    html = `<h2>${next ? 'You’re all caught up.' : 'That’s it for today.'}</h2>
      <p class="caption">${next ? `Next: ${HABITS[next.id].name.toLowerCase()} at ${coachTime(next.at)}` : 'Rest up. See you tomorrow.'}</p>`;
  }
  const row = Object.keys(HABITS).filter((id) => habitSet(id).on).map((id) => {
    const n = habitCount(id);
    return `<button class="${n ? 'on' : ''}" data-coach="start" data-habit="${id}" aria-label="Start: ${HABITS[id].name}. Done ${n} today">${HABITS[id].name}${n ? ` ✓${n > 1 ? n : ''}` : ''}</button>`;
  }).join('');
  const out = `<div class="coach-top"><span class="eyebrow">Coach</span><button class="link" data-go="settings" data-to="coach-set">Reminders</button></div>${html}<div class="finds">${row}</div>`;
  if (el.dataset.html !== out) { el.innerHTML = out; el.dataset.html = out; } // don't swap buttons mid-tap
}
const coachTime = (m) => { const x = (m + DAY_START * 60) % 1440; return fmtTime(`${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`); };

/* ===== Settings card ===== */
function renderCoachSettings() {
  const list = $('#coach-list');
  if (list.contains(document.activeElement) && document.activeElement.matches('[type=time], [type=number]')) return; // don't close the picker
  list.innerHTML = Object.keys(HABITS).map((id) => {
    const s = habitSet(id), n = HABITS[id].name;
    return `<li data-habit="${id}"><div class="coach-row"><b>${n}</b>
        <input type="number" inputmode="numeric" min="1" max="120" data-min value="${s.min}" aria-label="${n}: minutes"><span class="caption">min</span>
        <label class="switch"><input type="checkbox" data-hon ${s.on ? 'checked' : ''} aria-label="${n}: on"><span></span></label></div>
      ${s.on ? `<div class="coach-times">${s.times.map((t, i) => `<span><input type="time" data-time="${i}" value="${t}" aria-label="${n}: reminder ${i + 1}"><button data-coach="deltime" data-habit="${id}" data-i="${i}" aria-label="${n}: remove ${fmtTime(t)}">×</button></span>`).join('')}
        ${s.times.length < MAX_TIMES ? `<button class="link" data-coach="addtime" data-habit="${id}">+ Time</button>` : ''}</div>` : ''}</li>`;
  }).join('');
}

/* ===== Phone alerts: a calendar file that repeats daily ===== */
function buildICS(from = iso(new Date())) {
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//One Step//Coach//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const id of Object.keys(HABITS)) {
    const h = HABITS[id], s = habitSet(id);
    if (!s.on) continue;
    s.times.forEach((t, i) => out.push('BEGIN:VEVENT', `UID:one-step-${id}-${i}@one-step`, `DTSTAMP:${stamp}`,
      // No time zone: 10:30 stays 10:30 wherever you are
      `DTSTART:${from.replace(/-/g, '')}T${t.replace(':', '')}00`, `DURATION:PT${s.min}M`, 'RRULE:FREQ=DAILY', 'TRANSP:TRANSPARENT',
      `SUMMARY:${h.name} · ${s.min} min`, `DESCRIPTION:${h.how.replace(/([,;\\])/g, '\\$1')}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${h.name}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'));
  }
  out.push('END:VCALENDAR');
  return out.join('\r\n') + '\r\n';
}

/* ===== Wiring ===== */
function wireCoach() {
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-coach]');
    if (!t) return;
    const { coach: act, habit: id, slot } = t.dataset;
    if (act === 'start') { if (timer) openTimer(); else startTimer(id); }
    else if (act === 'open' && timer) openTimer();
    else if (act === 'finish' && timer) finishTimer();
    else if (act === 'cancel') { clearTimer(); renderCoach(); }
    else if (act === 'later' || act === 'skip') {
      const cd = coachDay();
      commit(() => {
        state.coachDay = act === 'skip' ? { ...cd, skip: [...cd.skip, slot] } : { ...cd, later: { ...cd.later, [slot]: dayMin(nowTime()) + 30 } };
      }, act === 'skip' ? 'Skipped. No problem.' : 'OK, in 30 minutes');
    }
    else if (act === 'addtime') { setHabit(id, { times: [...habitSet(id).times, '12:00'] }); save(); }
    else if (act === 'deltime') { const i = Number(t.dataset.i); setHabit(id, { times: habitSet(id).times.filter((_, j) => j !== i) }); save(); }
    else if (act === 'calendar') {
      const ics = buildICS();
      if (!ics.includes('BEGIN:VEVENT')) return toast('Add a time first');
      download('one-step-reminders.ics', ics, 'text/calendar');
    }
  });
  const list = $('#coach-list');
  list.addEventListener('change', (e) => {
    const id = e.target.closest('li')?.dataset.habit, d = e.target.dataset;
    if (!id) return;
    if ('hon' in d) setHabit(id, { on: e.target.checked });
    if ('min' in d && num(e.target.value) > 0) setHabit(id, { min: clamp(Math.round(num(e.target.value)), 1, 120) });
    if ('time' in d && isTime(e.target.value)) setHabit(id, { times: habitSet(id).times.map((t, i) => (i === Number(d.time) ? e.target.value : t)) });
    save();
  });
  list.addEventListener('focusout', () => setTimeout(renderCoachSettings, 0));
  // Keep the card current while the app is open, and when you come back to it
  setInterval(renderCoach, 30e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tickTimer(); renderCoach(); } });
  // Pick a running timer back up after the app was closed
  try { const t = JSON.parse(localStorage.getItem(TIMER_KEY)); if (t && HABITS[t.id] && t.start > 0 && t.min > 0 && isDate(t.date)) timer = t; } catch (_) {}
  if (timer) runTicker();
}
