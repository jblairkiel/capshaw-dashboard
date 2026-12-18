// Client-side mirror of server/lib/people.js. The server validates every write;
// these are here so the UI can render the same vocabulary.

export const WORSHIP_ROLES = [
  'Song Leader',
  'Opening Prayer',
  'Scripture Reading',
  'Communion',
  'Communion Assist',
  'Speaker',
  'Closing Prayer',
  'Usher',
  'Visuals',
  'Visual Preparation',
  'Announcements',
];

export const PREFERENCE_LEVELS = [
  { id: 'preferred',   label: 'Glad to',    hint: 'Happy to be scheduled for this',      tone: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  { id: 'willing',     label: 'Willing',    hint: 'Available if needed',                 tone: 'bg-blue-50 text-blue-700 border-blue-200' },
  { id: 'unavailable', label: 'Rather not', hint: 'Please do not schedule this',         tone: 'bg-gray-100 text-gray-500 border-gray-200' },
];

export const GENDER_OPTIONS = [
  { value: '',       label: 'Prefer not to say' },
  { value: 'male',   label: 'Male' },
  { value: 'female', label: 'Female' },
];

export const DIRECTORY_FIELDS = [
  { key: 'name',    label: 'Name',       placeholder: 'First Last' },
  { key: 'address', label: 'Address',    placeholder: '123 Main St' },
  { key: 'city',    label: 'City',       placeholder: 'Harvest' },
  { key: 'state',   label: 'State',      placeholder: 'AL' },
  { key: 'zip',     label: 'Zip',        placeholder: '35749' },
  { key: 'phone',   label: 'Home Phone', placeholder: '(256) 555-0100' },
  { key: 'cell',    label: 'Cell Phone', placeholder: '(256) 555-0101' },
  { key: 'email',   label: 'Email',      placeholder: 'name@example.com' },
  { key: 'notes',   label: 'Notes',      placeholder: '' },
  // Asked because this congregation rosters the worship jobs among its men, so
  // the serving schedule needs to know who may sign up. Never guessed from a
  // name, and "Prefer not to say" is a real answer.
  { key: 'gender', label: 'Gender', type: 'select', options: GENDER_OPTIONS },
];

// What each contact box does on a phone: the keyboard it opens, and, for the
// signed-in member's own household, which part of their address the phone may
// fill in. Email uses inputMode rather than type="email", so an odd address
// already in the directory never stops a save with the browser's own error.
// Names, phones and emails are never autofilled: these forms are as often for
// a spouse, a child or another member as for the person holding the phone.
const CONTACT_INPUTS = {
  name:    { autoCapitalize: 'words' },
  address: { autoComplete: 'street-address' },
  city:    { autoComplete: 'address-level2' },
  state:   { autoComplete: 'address-level1', autoCapitalize: 'characters' },
  zip:     { autoComplete: 'postal-code', inputMode: 'numeric' },
  phone:   { type: 'tel' },
  cell:    { type: 'tel' },
  email:   { inputMode: 'email', autoCapitalize: 'none', spellCheck: false },
};

const ADDRESS_KEYS = new Set(['address', 'city', 'state', 'zip']);

export function contactInputProps(key, { ownAddress = false } = {}) {
  const { autoComplete, ...rest } = CONTACT_INPUTS[key] ?? {};
  return {
    type: 'text',
    ...rest,
    autoComplete: ownAddress && ADDRESS_KEYS.has(key) && autoComplete ? autoComplete : 'off',
  };
}

export function levelInfo(level) {
  return PREFERENCE_LEVELS.find(l => l.id === level) ?? null;
}
