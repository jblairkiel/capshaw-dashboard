// A person's birthday and wedding anniversary as the profile form holds them
// (strings, '' for not given) and as the server keeps them (numbers or null).
// See server/lib/personDates.js, which keeps the same note.

export const YEAR_NOTE = 'Years are not shown to other members. They only see the month and day. '
  + 'The church office keeps the years to help organize classes and groups.';

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

const FIELDS = ['birth_month', 'birth_day', 'birth_year', 'anniversary_month', 'anniversary_day', 'anniversary_year'];

export const EMPTY_DATES = Object.freeze(Object.fromEntries(FIELDS.map(f => [f, null])));

// How many days the day list offers: February has 29 unless a full year that
// is not a leap year says otherwise; no month picked offers 31.
export function daysInMonth(month, year) {
  const m = Number(month);
  if (!Number.isInteger(m) || m < 1 || m > 12) return 31;
  const y = String(year || '').length === 4 ? Number(year) : 2000;
  return new Date(y, m, 0).getDate();
}

export function datesToForm(dates) {
  return Object.fromEntries(FIELDS.map(f => [f, dates?.[f] ? String(dates[f]) : '']));
}

// What the form sends. A day past the end of the month picked (the 31st, then
// April) is dropped, so the server asks for it again rather than refusing.
export function formToDates(form) {
  const out = Object.fromEntries(FIELDS.map(f => [f, form[f] === '' || form[f] === undefined ? null : Number(form[f])]));
  for (const kind of ['birth', 'anniversary']) {
    const day = out[`${kind}_day`];
    if (day && out[`${kind}_month`] && day > daysInMonth(out[`${kind}_month`], out[`${kind}_year`])) out[`${kind}_day`] = null;
  }
  return out;
}
