// What each part of a person's details says while it is closed, on Settings
// and in the Edit Member box (components/PersonSections.jsx). An empty string
// means nothing is filled in, and the part says so in its own words.
import { PREFERENCE_LEVELS } from './worship';
import { MONTH_NAMES } from './personDates';
import { displayLine } from './work';

export function photoSummary(person) {
  if (person.has_own_photo) return 'Own photo';
  if (person.has_family_photo) return 'Showing the family photo';
  return '';
}

export function contactSummary(person) {
  return [person.cell || person.phone, person.email].filter(Boolean).join(' · ');
}

export function workSummary(person) {
  return displayLine(person.work || {}) || '';
}

const shortDate = (month, day) => {
  const name = MONTH_NAMES[Number(month) - 1];
  return name && day ? `${name.slice(0, 3)} ${day}` : '';
};

export function datesSummary(person) {
  const d = person.dates || {};
  const birthday = shortDate(d.birth_month, d.birth_day);
  const anniversary = shortDate(d.anniversary_month, d.anniversary_day);
  return [
    birthday && `Birthday ${birthday}`,
    anniversary && `Anniversary ${anniversary}`,
  ].filter(Boolean).join(' · ');
}

export function worshipSummary(person) {
  const chosen = Object.entries(person.worship?.preferences ?? {});
  return chosen.length
    ? chosen
        .map(([role, level]) => `${role} (${PREFERENCE_LEVELS.find(l => l.id === level)?.label ?? level})`)
        .join(' · ')
    : 'No worship preferences set';
}
