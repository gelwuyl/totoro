// fourdSlipUi — pure UI helpers for the 4D planner's slip surfaces:
//   - distributeDigitInput: digit-box paste/typed/IME distribution
//   - sweepDaysInReplay: Sweep-day count over the replay's draw basis
//   - nextDrawDate: next 4D draw-day (Wed/Sat/Sun) label, today and Sweep flags
// Kept dependency-free (no React/JSX) so the Node engine harness can test
// the decision-rich behavior directly.

import { statsDraws } from './drawStats.js';

// First-Wednesday-of-the-month calendar fallback for Singapore Sweep days,
// mirroring DigitBox.jsx's isSweepDay (which is a .jsx module the Node harness
// cannot import). Callers in the UI pass that existing helper via
// `calendarFallback` so production has one calendar source; this copy keeps
// the pure module self-contained.
export function isSweepCalendarDay(dateStr) {
  if (typeof dateStr !== 'string') return false;
  const s = dateStr.trim();
  const MONTHS = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  };
  let d = null;
  let m = s.match(/^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/);
  if (m) {
    const mo = MONTHS[m[2].toLowerCase()];
    if (mo !== undefined) d = new Date(Number(m[3]), mo, Number(m[1]));
  } else {
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  if (!d || Number.isNaN(d.getTime())) return false;
  return d.getDay() === 3 && d.getDate() <= 7;
}

// Next draw-day from the 4D cadence (Wed/Sat/Sun — matches the archive's
// dates). Deliberately NO cut-off time: the exact sales cut-off is not
// hardcoded anywhere in this app, so "today on a draw day" simply says today.
// `isSweep` defaults to the pure calendar mirror; the UI passes DigitBox's
// isSweepDay so production keeps one calendar source.
export function nextDrawDate(from = new Date(), isSweep = isSweepCalendarDay) {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAY = 24 * 60 * 60 * 1000;
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  for (let i = 0; i < 7; i++) {
    const d = new Date(start.getTime() + i * DAY);
    const wd = d.getDay(); // 0 Sun · 3 Wed · 6 Sat
    if (wd === 0 || wd === 3 || wd === 6) {
      const label = `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
      return { label, today: i === 0, sweep: isSweep(label) };
    }
  }
  return null;
}

// Sweep days included in the archive replay, counted over the SAME draw basis
// slipReplayCurve walks: statsDraws(draws, { excludeSweep }) with the replay's
// default excludeSweep=false (so every row in the basis, win or lose). The
// row's `isSweepDay` flag is authoritative; the calendar heuristic is only a
// fallback for rows where the flag is absent (null/undefined).
export function sweepDaysInReplay(draws, {
  excludeSweep = false,
  calendarFallback = isSweepCalendarDay,
} = {}) {
  const rows = statsDraws(draws, { excludeSweep });
  let count = 0;
  for (const d of rows) {
    if (!d || typeof d !== 'object') continue;
    const flag = d.isSweepDay;
    const isSweep = flag == null ? Boolean(calendarFallback?.(d.date)) : Boolean(flag);
    if (isSweep) count += 1;
  }
  return count;
}

// Digit-box input distribution for the 4D four-box number entry.
// Inputs: { digits (4 strings), index (focused box 0–3), raw (event value or
// clipboard text), verb ('Entered' | 'Pasted'), fromPaste (boolean) }.
// Returns { digits: next 4 boxes, noteText: string|null, focusIndex: number|null }
// (focusIndex null means leave focus where it is).
//
// Rules:
// - Empty (no digits in raw): clear the focused box, no note, no focus move.
// - Typed/IME only (fromPaste false): a single digit, or a 2-char value whose
//   first char is the box's old digit (old "8" + typed "8" -> raw "88"), edits
//   only this box so one keystroke never clobbers the next box; a 4+ digit
//   typed/autofilled string is a whole 4D number and replaces all four boxes.
// - Clipboard paste (fromPaste true), ANY length: fills forward from the focused
//   box, keeping earlier boxes, ignoring + disclosing overflow past box 4, and
//   continuing at the next empty box (or staying on box 4). Paste bypasses the
//   IME-append guard so pasting "1234" into a box already showing "1"
//   distributes as a paste instead of being treated as one duplicate keypress.
// - Typed 1–3 digit strings (not covered above) follow the same forward-fill.
export function distributeDigitInput({ digits, index, raw, verb = 'Entered', fromPaste = false }) {
  const clean = String(raw ?? '').replace(/\D/g, '');
  const current = Array.isArray(digits) ? digits.slice(0, 4) : [];
  while (current.length < 4) current.push('');

  if (!clean) {
    current[index] = '';
    return { digits: current, noteText: null, focusIndex: null };
  }

  if (!fromPaste && (clean.length === 1 || (clean.length === 2 && clean[0] === current[index]))) {
    current[index] = clean.slice(-1);
    return {
      digits: current,
      noteText: null,
      focusIndex: index < 3 ? index + 1 : null,
    };
  }

  if (!fromPaste && clean.length >= 4) {
    const next = clean.slice(0, 4).split('');
    const extra = clean.length - 4;
    return {
      digits: next,
      noteText: extra > 0
        ? `${verb} "${clean}" — filled ${next.join('')}; ${extra} extra digit${extra === 1 ? '' : 's'} ignored`
        : null,
      focusIndex: 3,
    };
  }

  const take = Math.min(clean.length, 4 - index);
  const next = current.slice();
  for (let k = 0; k < take; k += 1) next[index + k] = clean[k];
  const overflow = clean.slice(take);
  return {
    digits: next,
    noteText: overflow.length > 0
      ? `${verb} "${clean}" into ${take === 1 ? 'box' : 'boxes'} ${index + 1}${take > 1 ? `–${index + take}` : ''} — "${overflow}" doesn't fit, ignored`
      : null,
    focusIndex: index + take < 4 ? index + take : index + take - 1,
  };
}
