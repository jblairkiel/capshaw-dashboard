// Work & School: the one-line summary a directory card shows, built the same
// way the server builds it (server/lib/personWork.js displayLine), so the form's
// preview says exactly what the card will.

export const STUDENT_LEVELS = [
  { id: 'k12',      label: 'K-12' },
  { id: 'college',  label: 'College' },
  { id: 'graduate', label: 'Graduate school' },
  { id: 'trade',    label: 'Trade school' },
];

const STUDENT_LABELS = {
  k12:      'Student',
  college:  'Student',
  graduate: 'Graduate student',
  trade:    'Trade school student',
};

export const GRADES = ['PK', 'K', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];

export const EMPTY_WORK = Object.freeze({
  occupation_title: '', occupation_code: '', occupation_category: '', employer: '',
  second_title: '', second_code: '', second_category: '',
  retired: false, stay_at_home: false,
  student_level: '', grade: '', major_title: '', major_code: '',
  school: '', show_school: false,
});

function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
}

export function gradeLabel(grade) {
  if (grade === 'PK') return 'Pre-K';
  if (grade === 'K')  return 'Kindergarten';
  const n = Number(grade);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? `${ordinal(n)} grade` : '';
}

export function hasWork(work) {
  return !!work && !!(work.occupation_title || work.second_title || work.employer
    || work.retired || work.stay_at_home || work.student_level);
}

export function displayLine(work) {
  if (!work) return '';
  const parts = [];

  if (work.student_level) {
    parts.push(STUDENT_LABELS[work.student_level] || 'Student');
    if (work.student_level === 'k12') {
      if (work.grade) parts.push(gradeLabel(work.grade));
    } else if (work.major_title) {
      parts.push(work.student_level === 'college' ? `${work.major_title} major` : work.major_title);
    }
    if (work.school) parts.push(work.school);
  }

  const status = work.retired ? '(Retired)' : work.stay_at_home ? '(Stay at home)' : '';
  const job = [status, work.occupation_title].filter(Boolean).join(' ');
  if (job) parts.push(work.employer && work.occupation_title ? `${job} · ${work.employer}` : job);
  if (work.second_title) parts.push(job ? `also ${work.second_title}` : work.second_title);

  return parts.join(' · ');
}
