import { useState, useEffect } from 'react';
import { EMPTY_DATES, YEAR_NOTE, MONTH_NAMES, daysInMonth, datesToForm, formToDates } from '../lib/personDates';

// One person's birthday and wedding anniversary, on My Household and in the
// directory keeper's edit box. A month and a day, and a year if they want to
// give it. Every member sees the month and day on Birthdays & Anniversaries;
// the years are for the church office only, which the note beside the year
// boxes says. Saving sends both to PUT /api/profile/person/:id/dates.
//
// "Married to" links the person to their spouse, picked from the others in the
// household (person.spouse_options). A couple keeps one anniversary: saving it
// here saves it for both of them (server/lib/spouses.js).

const input = 'mt-1 block w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-church-gold disabled:bg-gray-50';
const caption = 'text-sm font-medium text-gray-700';

function DateRow({ kind, label, form, set, disabled, who }) {
  const month = form[`${kind}_month`];
  const year  = form[`${kind}_year`];
  const days  = daysInMonth(month, year);
  return (
    <fieldset className="space-y-1">
      <legend className={caption}>{label}</legend>
      <div className="grid grid-cols-3 gap-2">
        <label className="block">
          <span className="sr-only">{`${label} month for ${who}`}</span>
          <select className={input} value={month} disabled={disabled}
            onChange={e => set({ [`${kind}_month`]: e.target.value })}>
            <option value="">Month</option>
            {MONTH_NAMES.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="sr-only">{`${label} day for ${who}`}</span>
          <select className={input} value={form[`${kind}_day`]} disabled={disabled}
            onChange={e => set({ [`${kind}_day`]: e.target.value })}>
            <option value="">Day</option>
            {Array.from({ length: days }, (_, i) => String(i + 1)).map(d => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="sr-only">{`${label} year for ${who}`}</span>
          <input type="text" inputMode="numeric" maxLength={4} className={input} value={year} disabled={disabled}
            placeholder="Year" onChange={e => set({ [`${kind}_year`]: e.target.value.replace(/\D/g, '') })} />
        </label>
      </div>
    </fieldset>
  );
}

const ANNIVERSARY = ['anniversary_month', 'anniversary_day', 'anniversary_year'];
const sameAnniversary = (a, b) => ANNIVERSARY.every(f => (a[f] || '') === (b[f] || ''));

// "June 2, 1990", or "June 2" without a year.
function spoken(form) {
  const month = MONTH_NAMES[Number(form.anniversary_month) - 1];
  if (!month || !form.anniversary_day) return '';
  return `${month} ${form.anniversary_day}${form.anniversary_year ? `, ${form.anniversary_year}` : ''}`;
}

const firstName = name => String(name || '').trim().split(/\s+/)[0] || name;

function SpouseRow({ person, options, spouseId, setSpouseId, disabled }) {
  return (
    <label className="block">
      <span className={caption}>Married to</span>
      <select className={input} value={spouseId} disabled={disabled}
        aria-label={`Married to, for ${person.name}`}
        onChange={e => setSpouseId(e.target.value)}>
        <option value="">Not linked</option>
        {options.map(o => (
          <option key={o.id} value={String(o.id)}>
            {o.name}{o.spouse_id && o.spouse_id !== person.id ? ' (linked to someone else)' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function BirthdayAnniversaryEditor({ person, disabled = false, onSaved, hideTitle = false }) {
  const saved = datesToForm(person.dates || EMPTY_DATES);
  const options = Array.isArray(person.spouse_options) ? person.spouse_options : null;
  const savedSpouse = person.spouse ? String(person.spouse.id) : '';
  const [form, setForm]     = useState(saved);
  const [spouseId, setSpouse] = useState(savedSpouse);
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState('');
  const [done, setDone]     = useState(false);

  // A save elsewhere (or a different person) starts the form again.
  const savedKey = JSON.stringify([person.dates || {}, savedSpouse]);
  useEffect(() => {
    setForm(datesToForm(person.dates || EMPTY_DATES));
    setSpouse(savedSpouse);
  }, [person.id, savedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = patch => { setForm(f => ({ ...f, ...patch })); setDone(false); };
  const dirty = JSON.stringify(form) !== JSON.stringify(saved) || spouseId !== savedSpouse;

  const spouse = options?.find(o => String(o.id) === spouseId) || null;
  const theirs = spouse ? datesToForm(spouse.dates || EMPTY_DATES) : null;

  // Picking a spouse whose profile has the anniversary fills it in here when
  // it is blank, so the couple's day is not lost.
  function setSpouseId(value) {
    setSpouse(value);
    setDone(false);
    const picked = options?.find(o => String(o.id) === value);
    if (!picked) return;
    const pickedForm = datesToForm(picked.dates || EMPTY_DATES);
    setForm(f => (!f.anniversary_month && pickedForm.anniversary_month
      ? { ...f, ...Object.fromEntries(ANNIVERSARY.map(k => [k, pickedForm[k]])) }
      : f));
  }

  // What the page says under the anniversary about the couple sharing it.
  let shared = '';
  if (spouse) {
    const who = firstName(spouse.name);
    if (spouseId !== savedSpouse && theirs.anniversary_month && !sameAnniversary(form, theirs)) {
      shared = spoken(form)
        ? `${spouse.name}'s profile says ${spoken(theirs)}. Saving puts ${spoken(form)} on both of you.`
        : `${spouse.name}'s profile says ${spoken(theirs)}. Saving keeps that for both of you.`;
    } else {
      shared = `Shared with ${who}. A change here changes ${who}'s too.`;
    }
  }

  async function save(e) {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      const res  = await fetch(`/api/profile/person/${person.id}/dates`, {
        method: 'PUT', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options
          ? { ...formToDates(form), spouse_id: spouseId ? Number(spouseId) : null }
          : formToDates(form)),
      });
      const json = await res.json().catch(() => ({}));
      if (!json.success) throw new Error(json.error || 'Could not save');
      setDone(true);
      onSaved?.(json.person, json.related || []);
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  }

  return (
    <form onSubmit={save} className="space-y-3" aria-label={`Birthday and anniversary for ${person.name}`}>
      <div>
        <h4 className={hideTitle ? 'sr-only' : 'text-sm font-semibold text-church-navy'}>Birthday &amp; Anniversary</h4>
        <p className="text-xs text-gray-500">Members see the month and day on Birthdays &amp; Anniversaries.</p>
      </div>

      <DateRow kind="birth" label="Birthday" form={form} set={set} disabled={disabled} who={person.name} />
      {options && (options.length > 0 || spouse) && (
        <SpouseRow person={person} options={options} spouseId={spouseId} setSpouseId={setSpouseId} disabled={disabled} />
      )}
      <DateRow kind="anniversary" label="Wedding anniversary" form={form} set={set} disabled={disabled} who={person.name} />
      {shared && <p className="text-xs text-gray-500">{shared}</p>}

      <p className="rounded-lg bg-church-gold/10 border border-church-gold/30 px-3 py-2 text-xs text-gray-700" role="note">
        {YEAR_NOTE}
      </p>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {!disabled && (
        <div className="flex items-center gap-3">
          <button type="submit" disabled={saving || !dirty} className="btn-primary text-sm disabled:opacity-50">
            {saving ? 'Saving…' : 'Save birthday & anniversary'}
          </button>
          {done && !dirty && <span className="text-xs text-emerald-600">Saved</span>}
        </div>
      )}
    </form>
  );
}
