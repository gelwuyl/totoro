// Pure 4D CSV import parser (the parse_4d.py schema) extracted from
// FourDAnalyzer.jsx so the Node harness can test its validation, header,
// duplicate and rejection rules without rendering JSX.
// Kept dependency-free (no React/JSX).

import { validateDrawRecord } from './drawStats.js';

export const FOURD_CSV_HEADER = ['drawNo', 'date', 'isSweepDay', 'd1st', 'd2nd', 'd3rd',
  ...Array.from({ length: 10 }, (_, i) => `s${i + 1}`),
  ...Array.from({ length: 10 }, (_, i) => `c${i + 1}`)];

// Parse + validate rows in the parse_4d.py CSV schema via validateDrawRecord.
// Returns { draws, skipped, duplicates, error } — malformed rows are never silently accepted.
export function parse4dCsv(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim() !== '');
  if (lines.length === 0) return { draws: [], skipped: 0, duplicates: 0, error: 'CSV needs a header and at least one draw row.' };
  const firstCells = lines[0].split(',').map(c => c.trim().replace(/^["']|["']$/g, ''));
  let start = 0;
  if (firstCells[0].toLowerCase() === 'drawno') {
    const headerOk = firstCells.length === FOURD_CSV_HEADER.length
      && FOURD_CSV_HEADER.every((name, idx) => firstCells[idx].toLowerCase() === name.toLowerCase());
    if (!headerOk) {
      return { draws: [], skipped: 0, duplicates: 0, error: `CSV header must be ${FOURD_CSV_HEADER.join(',')}.` };
    }
    start = 1;
  } else if (!/^\d+$/.test(firstCells[0])) {
    return { draws: [], skipped: 0, duplicates: 0, error: `CSV must start with the header ${FOURD_CSV_HEADER.join(',')} or with draw rows (drawNo first).` };
  }
  if (lines.length <= start) return { draws: [], skipped: 0, duplicates: 0, error: 'CSV needs a header and at least one draw row.' };
  const draws = [];
  const seen = new Set();
  let skipped = 0;
  let duplicates = 0;
  for (let i = start; i < lines.length; i++) {
    const cols = lines[i].split(',').map(c => c.trim().replace(/^["']|["']$/g, ''));
    if (cols.length !== FOURD_CSV_HEADER.length) { skipped++; continue; }
    if (!/^\d+$/.test(cols[0])) { skipped++; continue; }
    if (cols[2] !== 'true' && cols[2] !== 'false') { skipped++; continue; }
    const nums = cols.slice(3);
    const res = validateDrawRecord({
      drawNo: Number(cols[0]),
      date: cols[1],
      isSweepDay: cols[2] === 'true',
      '1st': nums[0],
      '2nd': nums[1],
      '3rd': nums[2],
      starter: nums.slice(3, 13),
      consolation: nums.slice(13, 23),
    });
    if (!res.ok) { skipped++; continue; }
    if (seen.has(res.draw.drawNo)) { duplicates++; continue; }
    seen.add(res.draw.drawNo);
    draws.push(res.draw);
  }
  if (draws.length === 0) return { draws, skipped, duplicates, error: 'No valid 4D draw rows found. Expected the parse_4d.py schema: drawNo,date,isSweepDay,d1st,d2nd,d3rd,s1..s10,c1..c10.' };
  return { draws, skipped, duplicates, error: null };
}
