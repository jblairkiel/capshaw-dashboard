// Birthdays and anniversaries: the date with its year, when known, and what
// the next one marks ("turns 64", "40 years").

// The church website keeps birthdays and anniversaries in one list. A wedding
// anniversary names a couple ("John & Sarah Miller") or its years ("15 yrs");
// a birthday names one person. The same guess the bulletin makes
// (server/lib/bulletinData.js looksLikeAnniversary).
export function looksLikeAnniversary(names) {
  const s = String(names || '');
  return /\s(?:&|and)\s/i.test(s) || /\b\d+\s*(?:yr|year)s?\b/i.test(s);
}

// A row from a profile says which it is; one from the church website's list
// is guessed from its names.
export function isAnniversary(a) {
  return a.kind ? a.kind === 'anniversary' : looksLikeAnniversary(a.names);
}

// "3/15/1962", or the date as the site gave it when the year is not known.
export function dateWithYear(a) {
  return a.year ? `${a.monthNum}/${a.day}/${a.year}` : a.date;
}

// "turns 64" for a birthday, "40 years" for an anniversary, on the next time
// the day comes round; '' when the year is not known.
export function milestone(a, nextYear) {
  if (!a.year || !nextYear) return '';
  const n = nextYear - a.year;
  if (n <= 0) return '';
  return isAnniversary(a) ? `${n} ${n === 1 ? 'year' : 'years'}` : `turns ${n}`;
}
