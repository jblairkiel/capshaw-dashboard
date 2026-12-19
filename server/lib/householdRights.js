// ─── Who may edit a household ────────────────────────────────────────────────
//
// What Blair asked for on Dec 18, 2026: both parents should be able to fully
// edit their household. The directory has no "head of household", so neither
// parent is above the other: every parent at an address may change everything
// about everybody there, and the things that belong to the whole household
// (the family photo, being left off the Member Map).
//
// A *parent* here is a grown-up at the address. The directory records no
// relationships, so the rule goes by what it does record about children:
//
//   - someone marked as a K-12 student on Work & School is a child, and
//   - someone whose recorded birthday makes them under 18 is a child.
//
// Everybody else counts as a parent. Most entries carry neither, and leaving
// them as grown-ups keeps every parent's rights whatever is filled in; the
// only people it narrows are children the household has marked as children.
// A child may still keep their own entry up to date, as before.
//
// The church office (admins, and whoever holds the `directory` area) may edit
// anybody, from the Member Directory.

const db = require('../db');
const { holdsArea } = require('../middleware/auth');
const { sameHousehold } = require('./people');

const ADULT_AGE = 18;

const getPerson = id => db.prepare('SELECT * FROM directory WHERE id = ?').get(id);

// Their age in whole years today, or null when no birth year is recorded.
function ageOf(personId, now = new Date()) {
  const row = db.prepare('SELECT birth_month, birth_day, birth_year FROM person_dates WHERE directory_id = ?').get(personId);
  if (!row?.birth_year) return null;
  let age = now.getFullYear() - row.birth_year;
  // Without a month and day, count the birthday as already had this year.
  if (row.birth_month && row.birth_day) {
    const month = now.getMonth() + 1;
    if (month < row.birth_month || (month === row.birth_month && now.getDate() < row.birth_day)) age -= 1;
  }
  return age;
}

function isK12Student(personId) {
  const row = db.prepare('SELECT student_level FROM person_work WHERE directory_id = ?').get(personId);
  return row?.student_level === 'k12';
}

function isChild(person, now = new Date()) {
  if (!person) return false;
  if (isK12Student(person.id)) return true;
  const age = ageOf(person.id, now);
  return age !== null && age < ADULT_AGE;
}

function isParent(person, now = new Date()) {
  return !!person && !isChild(person, now);
}

// The directory entry the account belongs to, or null when it has none.
function selfOf(user) {
  return user?.directory_id ? getPerson(user.directory_id) ?? null : null;
}

// May this account change this one person's details, photo, work and school,
// dates and worship preferences?
function canEditPerson(user, person) {
  if (!user || !person) return false;
  if (holdsArea(user, 'directory')) return true;
  const self = selfOf(user);
  if (!self) return false;
  if (self.id === person.id) return true;
  return sameHousehold(self, person) && isParent(self);
}

// May this account change what belongs to the whole household at this
// person's address: the family photo and the Member Map choice?
function canEditHousehold(user, person) {
  if (!user || !person) return false;
  if (holdsArea(user, 'directory')) return true;
  const self = selfOf(user);
  return !!self && sameHousehold(self, person) && isParent(self);
}

module.exports = {
  ADULT_AGE,
  ageOf,
  isChild,
  isParent,
  canEditPerson,
  canEditHousehold,
};
