// Small shared presentational helpers for the shell (Home + 4D views).
// Kept here so TotoAnalyzer.jsx stays byte-identical.

export function DigitBox({ digit, accent = 'emerald' }) {
  const styles = {
    emerald: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/40',
    slate: 'bg-slate-800/80 text-slate-200 border-slate-700',
  }[accent];
  return (
    <span className={`inline-flex items-center justify-center w-7 h-9 rounded-md border font-mono text-lg font-bold ${styles}`}>
      {digit}
    </span>
  );
}

// Renders a 4-digit number as positional digit boxes. Numbers arrive as
// zero-padded strings from the 4D database ("0715"); pad defensively anyway.
export function FourDigitNumber({ value, accent = 'emerald' }) {
  const digits = String(value).padStart(4, '0').split('');
  return (
    <span className="inline-flex gap-1">
      {digits.map((d, i) => <DigitBox key={i} digit={d} accent={accent} />)}
    </span>
  );
}

// Public Sweep-day exports remain available from the shell while the shared,
// Node-testable predicate lives in the engine module.
export { isSweepDay, parseLocalDate } from '../engines/fourd/sweepDay.js';
