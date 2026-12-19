import { useState, useEffect, useRef } from 'react';
import PersonPhoto from './PersonPhoto';
import TitlePicker from './TitlePicker';
import WorkCategoryManager from './WorkCategoryManager';
import { telHref } from '../lib/phone';
import { STUDENT_LEVELS } from '../lib/work';

// Find by work: the directory page's second view. One box finds people by job,
// field, major or workplace, nearest first in three bands (same work, same line
// of work, related fields); with nothing typed it lists the 23 fields and the
// students, with how many people are in each, and any category members added
// that somebody is in. The server does the matching and
// keeps a child's hidden school out (GET /api/work/find).
//
// `query` is what to look for: { q }, { code, label }, { field }, { students };
// the directory's card lines set it when a line is tapped. Anything narrowing
// the list (a search, a field, a status chip, leaving out retired people) shows
// a "Clear filters" button that puts all of it back.
//
// Whoever looks after the directory also gets a download: what is on screen,
// or with nothing picked, everybody by field (GET /api/work/export), and the
// Categories card for moving anybody's occupation to another category.

const STATUS_CHIPS = [
  { id: '',        label: 'Everyone' },
  { id: 'working', label: 'Working' },
  { id: 'retired', label: 'Retired' },
  { id: 'home',    label: 'Stay at home' },
  { id: 'student', label: 'Students' },
];

async function getJson(url, options) {
  const res  = await fetch(url, { credentials: 'include', ...options });
  const json = await res.json().catch(() => ({}));
  if (!json.success) throw new Error(json.error || 'Something went wrong');
  return json;
}

function queryString(query, status, includeRetired) {
  const p = new URLSearchParams();
  for (const key of ['q', 'code', 'field', 'students']) if (query[key]) p.set(key, query[key]);
  if (status) p.set('status', status);
  if (!includeRetired) p.set('retired', '0');
  return p.toString();
}

function PersonRow({ person }) {
  const call = telHref(person.cell || person.phone);
  return (
    <li className="flex items-start gap-3 py-2.5">
      <PersonPhoto person={person} size={40} />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-gray-800 leading-snug">{person.name}</p>
        {person.line && <p className="text-xs text-gray-500">{person.line}</p>}
        <div className="flex flex-wrap gap-x-3 mt-0.5">
          {call && <a href={call} className="text-xs text-church-navy hover:underline">📱 {person.cell || person.phone}</a>}
          {person.email && <a href={`mailto:${person.email}`} className="text-xs text-church-navy hover:underline truncate">✉ {person.email}</a>}
        </div>
      </div>
    </li>
  );
}

function Results({ result }) {
  const bands = result.bands.filter(b => b.people.length);
  if (!bands.length) {
    return <p className="text-sm text-gray-400 py-6 text-center">Nobody has added this yet. Add yours in Settings.</p>;
  }
  return (
    <div className="space-y-4">
      {bands.map(band => (
        <section key={band.id} aria-label={band.label}>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-400">
            {band.label} <span className="font-normal">({band.people.length})</span>
          </h4>
          <ul className="divide-y divide-gray-50">
            {band.people.map(p => <PersonRow key={p.id} person={p} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

function FieldButton({ f, onPick }) {
  return (
    <button type="button" onClick={() => onPick({ field: f.id, label: f.name })}
      disabled={!f.count}
      className="flex items-center justify-between px-3 py-2 rounded-lg border border-gray-100 text-sm text-left hover:border-church-gold/50 disabled:opacity-50 disabled:hover:border-gray-100">
      <span className="text-gray-700">{f.name}</span>
      <span className="text-xs text-gray-400">{f.count}</span>
    </button>
  );
}

function FieldList({ fields, onPick }) {
  if (!fields) return null;
  const studentTotal = Object.values(fields.students).reduce((a, b) => a + b, 0);
  const builtIn = fields.fields.filter(f => !f.custom);
  const added   = fields.fields.filter(f => f.custom);
  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-400">
        {fields.filled} of {fields.total} people have added their work or school.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
        {builtIn.map(f => <FieldButton key={f.id} f={f} onPick={onPick} />)}
      </div>
      {added.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-400 mb-1.5">Added by members</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
            {added.map(f => <FieldButton key={f.id} f={f} onPick={onPick} />)}
          </div>
        </div>
      )}
      <div>
        <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-400 mb-1.5">Students ({studentTotal})</h4>
        <div className="flex flex-wrap gap-1.5">
          {STUDENT_LEVELS.map(l => (
            <button key={l.id} type="button" disabled={!fields.students[l.id]}
              onClick={() => onPick({ students: l.id, label: `${l.label} students` })}
              className="px-3 py-1.5 rounded-full border border-gray-200 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50">
              {l.label} · {fields.students[l.id]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── The directory keeper's tools ────────────────────────────────────────────

function KeeperTools() {
  const [data, setData]   = useState(null);
  const [open, setOpen]   = useState(false);
  const [error, setError] = useState('');
  const [picks, setPicks] = useState({});
  const [term, setTerm]   = useState({ word: '', pick: { title: '', code: '' } });

  useEffect(() => {
    if (!open || data) return;
    getJson('/api/work/typed').then(setData).catch(err => setError(err.message));
  }, [open, data]);

  async function post(url, body) {
    setError('');
    try {
      const json = await getJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      setData(prev => ({ typed: json.typed ?? prev.typed, terms: json.terms }));
      return true;
    } catch (err) { setError(err.message); return false; }
  }

  async function removeTerm(id) {
    try {
      const json = await getJson(`/api/work/terms/${id}`, { method: 'DELETE' });
      setData(prev => ({ ...prev, terms: json.terms }));
    } catch (err) { setError(err.message); }
  }

  return (
    <div className="card">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="w-full flex items-center justify-between text-left">
        <span className="text-sm font-semibold text-church-navy">Typed titles</span>
        <span className="text-xs text-gray-400">{open ? 'Hide' : 'For the directory keeper'}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-4">
          {error && <p className="text-sm text-red-600">{error}</p>}
          {!data ? <p className="text-xs text-gray-400">Loading…</p> : (
            <>
              <div>
                <p className="text-xs text-gray-500 mb-2">Jobs people typed that matched nothing on the list. Match one and everybody who typed it is found by its field.</p>
                {data.typed.length === 0 && <p className="text-xs text-gray-400">None right now.</p>}
                <ul className="space-y-2">
                  {data.typed.map(t => (
                    <li key={t.title} className="flex items-end gap-2">
                      <div className="flex-1">
                        <TitlePicker
                          label={`${t.title} (${t.count})`}
                          value={picks[t.title] || { title: '', code: '' }}
                          onChange={v => setPicks(p => ({ ...p, [t.title]: v }))}
                          placeholder="Match to…"
                        />
                      </div>
                      <button type="button" className="btn-primary text-xs mb-0.5" disabled={!picks[t.title]?.code}
                        onClick={() => post('/api/work/typed/match', { title: t.title, code: picks[t.title].code })}>
                        Match
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="pt-3 border-t border-gray-100">
                <p className="text-xs text-gray-500 mb-2">Words this congregation uses for a job, offered in the picker.</p>
                <ul className="mb-2 space-y-1">
                  {data.terms.map(t => (
                    <li key={t.id} className="flex items-center justify-between text-sm">
                      <span>{t.term} <span className="text-xs text-gray-400">→ {t.occupation}</span></span>
                      <button type="button" className="text-xs text-gray-400 hover:text-red-500" onClick={() => removeTerm(t.id)}>Remove</button>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="block flex-1 min-w-[8rem]">
                    <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">Word</span>
                    <input type="text" value={term.word} onChange={e => setTerm(t => ({ ...t, word: e.target.value }))}
                      className="mt-1 block w-full border border-gray-200 rounded-lg px-3 py-2 text-sm" placeholder="e.g. Test Conductor" />
                  </label>
                  <div className="flex-1 min-w-[10rem]">
                    <TitlePicker label="Means" value={term.pick} onChange={v => setTerm(t => ({ ...t, pick: v }))} placeholder="Pick a job" />
                  </div>
                  <button type="button" className="btn-primary text-xs mb-0.5" disabled={!term.word.trim() || !term.pick.code}
                    onClick={async () => {
                      if (await post('/api/work/terms', { term: term.word, code: term.pick.code })) {
                        setTerm({ word: '', pick: { title: '', code: '' } });
                      }
                    }}>
                    Add
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ─── The view ────────────────────────────────────────────────────────────────

export default function FindByWork({ query, onQuery, canKeep = false }) {
  const [text, setText]         = useState(query.q || '');
  const [status, setStatus]     = useState('');
  const [includeRetired, setIncludeRetired] = useState(true);
  const [fields, setFields]     = useState(null);
  const [result, setResult]     = useState(null);
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');
  const timer = useRef(null);

  const searching = !!(query.q || query.code || query.field || query.students);

  useEffect(() => {
    getJson('/api/work/fields').then(setFields).catch(err => setError(err.message));
  }, []);

  useEffect(() => { if (!query.q) setText(''); }, [query]);

  useEffect(() => {
    if (!searching) { setResult(null); return; }
    let cancelled = false;
    setLoading(true); setError('');
    getJson(`/api/work/find?${queryString(query, status, includeRetired)}`)
      .then(json => { if (!cancelled) setResult(json); })
      .catch(err => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [query, status, includeRetired, searching]);

  useEffect(() => () => clearTimeout(timer.current), []);

  function type(value) {
    setText(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onQuery(value.trim() ? { q: value.trim() } : {}), 250);
  }

  const heading = query.label || result?.title || query.q;
  const filtered = searching || !!status || !includeRetired;

  function clearAll() {
    clearTimeout(timer.current);
    setText('');
    setStatus('');
    setIncludeRetired(true);
    onQuery({});
  }

  function backToFields() {
    clearTimeout(timer.current);
    setText('');
    onQuery({});
  }

  const exportQuery = queryString(query, status, includeRetired);
  const exportHref = `/api/work/export${exportQuery ? `?${exportQuery}` : ''}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
        <input
          type="search"
          value={text}
          onChange={e => type(e.target.value)}
          placeholder="Search a job, field, major or workplace…"
          aria-label="Search a job, field, major or workplace"
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-church-navy w-full sm:w-80"
        />
        {filtered && (
          <button type="button" onClick={clearAll}
            className="inline-flex items-center gap-1.5 self-start sm:self-auto px-3 py-1.5 rounded-full border border-church-navy text-xs font-medium text-church-navy hover:bg-church-navy hover:text-church-gold">
            <span aria-hidden="true">✕</span> Clear filters
          </button>
        )}
        {canKeep && (
          <a href={exportHref} download
            className="inline-flex items-center gap-1.5 self-start sm:self-auto sm:ml-auto px-3 py-1.5 rounded-lg border border-gray-200 text-xs text-gray-600 hover:bg-gray-50">
            <span aria-hidden="true">⬇</span> {searching ? 'Download this list' : 'Download members by field'} (Excel)
          </a>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {STATUS_CHIPS.map(c => (
          <button key={c.id} type="button" onClick={() => setStatus(c.id)} aria-pressed={status === c.id}
            className={`px-2.5 py-1 rounded-full text-xs border ${status === c.id ? 'bg-church-navy text-church-gold border-church-navy' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
            {c.label}
          </button>
        ))}
        <label className="inline-flex items-center gap-1.5 text-xs text-gray-600 ml-2">
          <input type="checkbox" checked={includeRetired} onChange={e => setIncludeRetired(e.target.checked)} />
          Include retired
        </label>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="card">
        {searching ? (
          <>
            <button type="button" onClick={backToFields} className="text-xs text-church-navy hover:underline mb-2">
              ← Back to the list of fields
            </button>
            {heading && <h3 className="font-semibold text-church-navy mb-3">{heading}</h3>}
            {loading && !result ? <p className="text-sm text-gray-400">Looking…</p> : result && <Results result={result} />}
          </>
        ) : (
          <FieldList fields={fields} onPick={onQuery} />
        )}
      </div>

      {canKeep && <WorkCategoryManager />}
      {canKeep && <KeeperTools />}

      {fields?.sources?.onet?.release && (
        <p className="text-[11px] text-gray-400">
          Job titles from the O*NET {fields.sources.onet.release} Database (U.S. Department of Labor), used under CC BY 4.0 and trimmed for this site. More on the How it works tab of FAQ&apos;s/How it works.
        </p>
      )}
    </div>
  );
}
