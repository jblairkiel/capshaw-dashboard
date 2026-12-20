import { useState, useEffect, useRef } from 'react';
import TitlePicker from './TitlePicker';
import CategoryPicker from './CategoryPicker';
import { EMPTY_WORK, STUDENT_LEVELS, GRADES, gradeLabel, displayLine } from '../lib/work';

// One person's Work & School: occupation (picked or typed), a Retired or Stay
// at home tick (only one), an optional employer and second occupation, and for
// a student a grade or a major. Shown on My Household for each person and in
// the directory keeper's edit box. The preview line is what the directory card
// will say. Each occupation has a category for Find by work: automatic from the
// job, another one picked, or a new one the person adds. Saving sends the
// whole section to PUT /api/profile/person/:id/work.

const input = 'mt-1 block w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-church-gold disabled:bg-gray-50';
const caption = 'text-sm font-medium text-gray-700';

function Tick({ label, checked, onChange, disabled }) {
  return (
    <label className="inline-flex items-center gap-1.5 text-sm text-gray-700 select-none">
      <input type="checkbox" className="rounded border-gray-300" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

const codesOf = work => ({ occupation_code: work.occupation_code || '', second_code: work.second_code || '' });

export default function WorkSchoolEditor({ person, disabled = false, onSaved, hideTitle = false }) {
  const saved = { ...EMPTY_WORK, ...(person.work || {}) };
  const [form, setForm]     = useState(saved);
  const [second, setSecond] = useState(!!saved.second_title);
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState('');
  const [done, setDone]     = useState(false);
  const [categories, setCategories] = useState(null);
  // The code of the job last picked from the list, per job box.
  const jobCodes = useRef(codesOf(saved));

  useEffect(() => {
    let cancelled = false;
    fetch('/api/work/categories', { credentials: 'include' })
      .then(res => res.json())
      .then(json => { if (!cancelled && json?.success) setCategories(json.categories); })
      .catch(() => { /* the category pickers just stay hidden */ });
    return () => { cancelled = true; };
  }, []);

  // A save elsewhere (or a different person) starts the form again.
  const savedKey = JSON.stringify(person.work || {});
  useEffect(() => {
    const next = { ...EMPTY_WORK, ...(person.work || {}) };
    setForm(next);
    setSecond(!!next.second_title);
    jobCodes.current = { ...codesOf(next) };
  }, [person.id, savedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = patch => { setForm(f => ({ ...f, ...patch })); setDone(false); };

  // A different job picked from the list goes back to its own category.
  // Typing in the box clears the job's code, so the last job picked from the
  // list is remembered here: picking that same job again keeps the category.
  const pickJob = (titleKey, codeKey, catKey) => v => {
    setDone(false);
    const current = jobCodes.current[codeKey] || '';
    if (v.code) jobCodes.current[codeKey] = v.code;
    setForm(f => {
      const changedJob = v.code && v.code !== (f[codeKey] || current);
      return { ...f, [titleKey]: v.title, [codeKey]: v.code, ...(changedJob || !v.title ? { [catKey]: '' } : {}) };
    });
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const prior = form.retired || form.stay_at_home;
  const student = !!form.student_level;
  const line = displayLine(form);

  async function save(e) {
    e?.preventDefault();
    setSaving(true); setError('');
    try {
      const res  = await fetch(`/api/profile/person/${person.id}/work`, {
        method: 'PUT', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(second ? form : { ...form, second_title: '', second_code: '', second_category: '' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!json.success) throw new Error(json.error || 'Could not save');
      setDone(true);
      onSaved?.(json.person);
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  }

  return (
    <form onSubmit={save} className="space-y-3" aria-label={`Work and school for ${person.name}`}>
      <div>
        <h4 className={hideTitle ? 'sr-only' : 'text-sm font-semibold text-church-navy'}>Work &amp; School</h4>
        <p className="text-xs text-gray-500">Type in your own words and pick the closest match. Members see this in the directory.</p>
      </div>

      <TitlePicker
        label={prior ? 'Prior occupation' : 'Occupation'}
        value={{ title: form.occupation_title, code: form.occupation_code }}
        onChange={pickJob('occupation_title', 'occupation_code', 'occupation_category')}
        placeholder={form.stay_at_home ? 'Optional' : 'e.g. Registered Nurse, Electrician, Preacher'}
        disabled={disabled}
      />

      {form.occupation_title && categories && (
        <CategoryPicker
          label="Category"
          code={form.occupation_code}
          value={form.occupation_category}
          onChange={id => set({ occupation_category: id })}
          categories={categories}
          onCategories={setCategories}
          disabled={disabled}
        />
      )}

      <div className="flex flex-wrap gap-4">
        <Tick label="Retired" checked={form.retired} disabled={disabled}
          onChange={v => set({ retired: v, stay_at_home: v ? false : form.stay_at_home })} />
        <Tick label="Stay at home" checked={form.stay_at_home} disabled={disabled}
          onChange={v => set({ stay_at_home: v, retired: v ? false : form.retired })} />
      </div>

      {(form.occupation_title || form.employer) && (
        <label className="block">
          <span className={caption}>{prior ? 'Where (optional)' : 'Employer (optional)'}</span>
          <input type="text" className={input} value={form.employer} disabled={disabled}
            placeholder="e.g. Huntsville Hospital" onChange={e => set({ employer: e.target.value })} />
        </label>
      )}

      {second ? (
        <>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <TitlePicker
              label="Second occupation"
              value={{ title: form.second_title, code: form.second_code }}
              onChange={pickJob('second_title', 'second_code', 'second_category')}
              placeholder="e.g. Cattle Farmer"
              disabled={disabled}
            />
          </div>
          {!disabled && (
            <button type="button" className="text-xs text-gray-400 hover:text-red-500 pb-2"
              onClick={() => { setSecond(false); set({ second_title: '', second_code: '', second_category: '' }); }}>
              Remove
            </button>
          )}
        </div>
        {form.second_title && categories && (
          <CategoryPicker
            label="Second occupation's category"
            code={form.second_code}
            value={form.second_category}
            onChange={id => set({ second_category: id })}
            categories={categories}
            onCategories={setCategories}
            disabled={disabled}
          />
        )}
        </>
      ) : (!disabled && (
        <button type="button" className="text-xs text-church-navy hover:underline" onClick={() => setSecond(true)}>
          + Add another occupation
        </button>
      ))}

      <div className="pt-1">
        <Tick label="Currently a student" checked={student} disabled={disabled}
          onChange={v => set(v ? { student_level: 'college' } : { student_level: '', grade: '', major_title: '', major_code: '', school: '', show_school: false })} />
      </div>

      {student && (
        <div className="space-y-3 pl-3 border-l-2 border-church-gold/30">
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Kind of school">
            {STUDENT_LEVELS.map(l => (
              <button key={l.id} type="button" role="radio" aria-checked={form.student_level === l.id} disabled={disabled}
                onClick={() => set({ student_level: l.id, ...(l.id === 'k12' ? { major_title: '', major_code: '' } : { grade: '', show_school: false }) })}
                className={`px-2.5 py-1 rounded-full text-xs border ${form.student_level === l.id ? 'bg-church-navy text-church-gold border-church-navy' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                {l.label}
              </button>
            ))}
          </div>

          {form.student_level === 'k12' ? (
            <label className="block">
              <span className={caption}>Grade</span>
              <select className={input} value={form.grade} disabled={disabled} onChange={e => set({ grade: e.target.value })}>
                <option value="">Choose a grade</option>
                {GRADES.map(g => <option key={g} value={g}>{gradeLabel(g)}</option>)}
              </select>
            </label>
          ) : (
            <TitlePicker
              kind="major"
              label="Major or concentration"
              value={{ title: form.major_title, code: form.major_code }}
              onChange={v => set({ major_title: v.title, major_code: v.code })}
              placeholder="e.g. Nursing, Mechanical Engineering"
              disabled={disabled}
            />
          )}

          <label className="block">
            <span className={caption}>School (optional)</span>
            <input type="text" className={input} value={form.school} disabled={disabled}
              placeholder={form.student_level === 'k12' ? 'e.g. Madison Academy' : 'e.g. UAH'}
              onChange={e => set({ school: e.target.value })} />
          </label>

          {form.student_level === 'k12' && (
            <div>
              <Tick label="Show the school name to other families" checked={form.show_school} disabled={disabled}
                onChange={v => set({ show_school: v })} />
              <p className="text-xs text-gray-400 mt-0.5">Off, only your household sees it.</p>
            </div>
          )}
        </div>
      )}

      <div className="rounded-lg bg-gray-50 px-3 py-2">
        <span className="text-[11px] uppercase tracking-wide text-gray-400">On the directory</span>
        <p className="text-sm text-gray-600" data-testid="work-preview">{line || 'Nothing yet'}</p>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {!disabled && (
        <div className="flex items-center gap-3">
          <button type="submit" disabled={saving || !dirty} className="btn-primary text-sm disabled:opacity-50">
            {saving ? 'Saving…' : 'Save work & school'}
          </button>
          {done && !dirty && <span className="text-xs text-emerald-600">Saved</span>}
        </div>
      )}
    </form>
  );
}
