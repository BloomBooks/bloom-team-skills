// Which days the dashboard's History covers: today and the WEEKDAYS - 1 weekdays (Monday to
// Friday) before it, in this machine's time zone. standup.mjs builds History's days, and
// reviewed.mjs looks for merges as far back as History reaches; standup.mjs imports reviewed.mjs
// when run on its own, so these live here rather than in either.

export const WEEKDAYS = 3;

// The local calendar day of a time, as "2026-11-06".
export function dayOf(t) {
  const d = new Date(t);
  const two = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
// The first day that History covers: the weekday WEEKDAYS - 1 weekdays before today.
export function historyStart(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let n = 0; n < WEEKDAYS - 1;) { d.setDate(d.getDate() - 1); if (d.getDay() % 6) n++; }
  return dayOf(d);
}
