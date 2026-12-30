// Shared Singapore Sweep calendar predicate for 4D views and engines.
// Kept dependency-free so the Node engine harness exercises the same function
// the UI imports through the shell re-export.

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

// Parse "DD Mon YYYY" (the database date format) or ISO "YYYY-MM-DD" into a
// local Date; null when unrecognised. Deliberately avoids `new Date(str)` —
// its "DD Mon YYYY" parsing is implementation-dependent and UTC-based, so a
// "01 Aug 2026" string can land on 31 Jul in negative-offset timezones.
export function parseLocalDate(s) {
  let m = s.match(/^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/);
  if (m) {
    const mo = MONTHS[m[2].toLowerCase()];
    return mo === undefined ? null : new Date(Number(m[3]), mo, Number(m[1]));
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

// True for Singapore Sweep days (first Wednesday of the month, since Apr 1993):
// 4D results on those days are the last 4 digits of Sweep prizes, not machine draws.
// The database's own `isSweepDay` field is authoritative where present; this
// derivation is the fallback for rows without the field.
export function isSweepDay(dateStr) {
  if (typeof dateStr !== 'string') return false;
  const d = parseLocalDate(dateStr.trim());
  if (!d || isNaN(d.getTime())) return false;
  return d.getDay() === 3 && d.getDate() <= 7;
}
