import { useState, useId } from 'react';
import { contactInputProps, GENDER_OPTIONS } from '../lib/worship';

// The contact boxes for one person, in small groups instead of one long
// column: name; phone and email; address (city, state and zip on one line);
// then gender and the office's notes. Used by My Household's contact form and
// by the directory keeper's Add / Edit Member box, which pass the boxes they
// have (`keys`) and hold the values themselves.
//
// `collapseAddress` shows an address already on file as one line with a
// Change button, for Settings, where moving the whole household has its own
// button and a change here moves just this one person.

const input = 'mt-1 block w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-church-gold disabled:bg-gray-50 disabled:text-gray-500';
const caption = 'text-sm font-medium text-gray-700';
const groupTitle = 'text-xs font-semibold text-gray-500 uppercase tracking-wide';

const LABELS = {
  name:    'Full name',
  cell:    'Cell phone',
  phone:   'Home phone',
  email:   'Email',
  address: 'Street address',
  city:    'City',
  state:   'State',
  zip:     'Zip',
  gender:  'Gender',
  notes:   'Notes for the church office',
};

const PLACEHOLDERS = {
  name:    'First Last',
  address: '123 Main St',
  city:    'Harvest',
  state:   'AL',
  zip:     '35749',
  phone:   '(256) 555-0100',
  cell:    '(256) 555-0101',
  email:   'name@example.com',
};

function Box({ k, value, onChange, disabled, ownAddress, className = '' }) {
  return (
    <label className={`block ${className}`}>
      <span className={caption}>{LABELS[k]}</span>
      <input
        {...contactInputProps(k, { ownAddress })}
        disabled={disabled}
        value={value ?? ''}
        placeholder={PLACEHOLDERS[k]}
        onChange={e => onChange(k, e.target.value)}
        className={input}
      />
    </label>
  );
}

function oneLine(form) {
  const street = (form.address || '').trim();
  const rest = [form.city, [form.state, form.zip].filter(Boolean).join(' ')].filter(s => (s || '').trim()).join(', ');
  return [street, rest].filter(Boolean).join(', ');
}

export default function ContactFields({
  keys, form, onChange, disabled = false, ownAddress = false,
  collapseAddress = false, genderHint = false, who = '',
}) {
  const has = k => keys.includes(k);
  const line = oneLine(form);
  const [showAddress, setShowAddress] = useState(() => !collapseAddress || !line);
  const notesHint = useId();
  const box = (k, className) => (
    <Box k={k} value={form[k]} onChange={onChange} disabled={disabled} ownAddress={ownAddress} className={className} />
  );
  const first = String(who || '').trim().split(/\s+/)[0];

  return (
    <div className="space-y-5">
      {has('name') && box('name')}

      {(has('cell') || has('phone') || has('email')) && (
        <fieldset className="space-y-3">
          <legend className={groupTitle}>Phone and email</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {has('cell') && box('cell')}
            {has('phone') && box('phone')}
            {has('email') && box('email', 'sm:col-span-2')}
          </div>
        </fieldset>
      )}

      {has('address') && (
        <fieldset className="space-y-3">
          <legend className={groupTitle}>Address</legend>
          {showAddress ? (
            <>
              {box('address')}
              <div className="grid grid-cols-6 gap-3">
                {box('city', 'col-span-6 sm:col-span-3')}
                {box('state', 'col-span-2 sm:col-span-1')}
                {box('zip', 'col-span-4 sm:col-span-2')}
              </div>
              {collapseAddress && line && (
                <p className="text-xs text-gray-500">
                  This changes the address for {first || 'this person'} only. To move everyone at once,
                  use Move household under Household.
                </p>
              )}
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-gray-700">{line}</p>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => setShowAddress(true)}
                  className="text-sm font-medium text-church-navy underline underline-offset-2 hover:text-church-gold"
                >
                  Change
                </button>
              )}
            </div>
          )}
        </fieldset>
      )}

      {(has('gender') || has('notes')) && (
        <fieldset className="space-y-3">
          <legend className={groupTitle}>Other details</legend>
          {has('gender') && (
            <label className="block">
              <span className={caption}>{LABELS.gender}</span>
              <select
                disabled={disabled}
                value={form.gender ?? ''}
                aria-label="Gender"
                onChange={e => onChange('gender', e.target.value)}
                className={`${input} bg-white`}
              >
                {GENDER_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              {genderHint && !disabled && (
                <span className="block text-xs text-gray-500 mt-1">
                  The men of the congregation can sign up for worship jobs on the Serving Schedule.
                </span>
              )}
            </label>
          )}
          {has('notes') && (
            <div>
              <label className="block">
                <span className={caption}>{LABELS.notes}</span>
                <textarea
                  rows={2}
                  disabled={disabled}
                  value={form.notes ?? ''}
                  aria-describedby={notesHint}
                  onChange={e => onChange('notes', e.target.value)}
                  className={input}
                />
              </label>
              <p id={notesHint} className="text-xs text-gray-500 mt-1">
                Only the people who look after the directory see this.
              </p>
            </div>
          )}
        </fieldset>
      )}
    </div>
  );
}
