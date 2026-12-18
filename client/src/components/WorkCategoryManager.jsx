import { useState, useEffect, useMemo } from 'react';

// Find by work → Categories, for whoever looks after the directory (and
// admins). Every category with the occupations in it, and those in none. Tick
// any occupations, anybody's, and move them to another category, or back to
// the one their job gives. A category a member added can be renamed, merged
// into another, or removed (its occupations go back to their job's category).
// The 23 built-in fields stay as they are. See server/lib/workCategories.js.

const AUTOMATIC = '';
const UNPICKED  = '-';
const field = 'border border-gray-200 rounded-lg px-2 py-1.5 text-sm';

async function call(url, options = {}) {
  const res  = await fetch(url, {
    credentials: 'include',
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!json.success) throw new Error(json.error || 'Something went wrong');
  return json;
}

const keyOf = o => `${o.directory_id}:${o.slot}`;

function Occupation({ entry, ticked, onTick, names }) {
  const status = entry.retired ? ' (retired)' : entry.stay_at_home ? ' (stay at home)' : '';
  return (
    <li className="flex items-start gap-2 py-1">
      <input type="checkbox" className="mt-1 rounded border-gray-300" checked={ticked}
        aria-label={`${entry.name}: ${entry.title}`} onChange={e => onTick(e.target.checked)} />
      <div className="text-sm">
        <span className="text-gray-800">{entry.name}</span>
        <span className="text-gray-500"> · {entry.title}{status}{entry.slot === 'second' ? ' (second job)' : ''}</span>
        {entry.by_hand && (
          <span className="block text-[11px] text-gray-400">
            Put here by hand{entry.automatic && names.get(entry.automatic) ? `; the job alone would go in ${names.get(entry.automatic)}` : ''}
          </span>
        )}
      </div>
    </li>
  );
}

function Section({ title, badge, entries, open, onToggle, picked, onTick, onTickAll, names, children }) {
  const allTicked = entries.length > 0 && entries.every(e => picked.has(keyOf(e)));
  return (
    <section className="border border-gray-100 rounded-lg" aria-label={title}>
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="w-full flex items-center justify-between px-3 py-2 text-left">
        <span className="text-sm text-gray-700">
          {title}
          {badge && <span className="ml-2 text-[11px] text-gray-400">{badge}</span>}
        </span>
        <span className="text-xs text-gray-400">{entries.length}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-2">
          {children}
          {entries.length > 0 ? (
            <>
              <label className="inline-flex items-center gap-1.5 text-xs text-gray-500">
                <input type="checkbox" checked={allTicked} onChange={e => onTickAll(entries, e.target.checked)} />
                Tick all {entries.length}
              </label>
              <ul>
                {entries.map(e => (
                  <Occupation key={keyOf(e)} entry={e} names={names}
                    ticked={picked.has(keyOf(e))} onTick={v => onTick(e, v)} />
                ))}
              </ul>
            </>
          ) : <p className="text-xs text-gray-400">Nobody is in it right now.</p>}
        </div>
      )}
    </section>
  );
}

function CustomTools({ category, others, onChange }) {
  const [name, setName]   = useState(category.name);
  const [into, setInto]   = useState(UNPICKED);
  const [busy, setBusy]   = useState(false);

  async function run(url, options, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    try { await onChange(url, options); } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-wrap items-end gap-2 pb-2 border-b border-gray-50">
      <label className="block">
        <span className="block text-[11px] uppercase tracking-wide text-gray-400">Rename</span>
        <input type="text" className={field} value={name} maxLength={40} onChange={e => setName(e.target.value)} />
      </label>
      <button type="button" className="btn-primary text-xs" disabled={busy || !name.trim() || name.trim() === category.name}
        onClick={() => run(`/api/work/categories/${category.id}`, { method: 'PUT', body: JSON.stringify({ name }) })}>
        Save name
      </button>
      <label className="block">
        <span className="block text-[11px] uppercase tracking-wide text-gray-400">Merge into</span>
        <select className={field} value={into} onChange={e => setInto(e.target.value)}>
          <option value={UNPICKED}>Choose…</option>
          {others.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <button type="button" className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50" disabled={busy || into === UNPICKED}
        onClick={() => run(`/api/work/categories/${category.id}/merge`, { method: 'POST', body: JSON.stringify({ into }) },
          `Move everybody in "${category.name}" to "${others.find(c => c.id === into)?.name}" and remove "${category.name}"?`)}>
        Merge
      </button>
      <button type="button" className="text-xs text-gray-400 hover:text-red-500 ml-auto" disabled={busy}
        onClick={() => run(`/api/work/categories/${category.id}`, { method: 'DELETE' },
          `Remove "${category.name}"? Anybody in it goes back to the category their job gives.`)}>
        Remove category
      </button>
    </div>
  );
}

export default function WorkCategoryManager() {
  const [open, setOpen]       = useState(false);
  const [board, setBoard]     = useState(null);
  const [error, setError]     = useState('');
  const [note, setNote]       = useState('');
  const [picked, setPicked]   = useState(() => new Set());
  const [target, setTarget]   = useState(UNPICKED);
  const [expanded, setExpanded] = useState(() => new Set(['none']));
  const [filter, setFilter]   = useState('');
  const [newName, setNewName] = useState('');
  const [similar, setSimilar] = useState(null);

  useEffect(() => {
    if (!open || board) return;
    call('/api/work/categories/board').then(setBoard).catch(err => setError(err.message));
  }, [open, board]);

  const names = useMemo(() => new Map((board?.categories || []).map(c => [c.id, c.name])), [board]);

  async function change(url, options) {
    setError(''); setNote('');
    try {
      const json = await call(url, options);
      setBoard(json);
      return json;
    } catch (err) { setError(err.message); return null; }
  }

  async function move() {
    const items = [...picked].map(k => { const [id, slot] = k.split(':'); return { directory_id: Number(id), slot }; });
    const json = await change('/api/work/categories/move', {
      method: 'POST', body: JSON.stringify({ items, category: target === UNPICKED ? AUTOMATIC : target }),
    });
    if (json) {
      setNote(`Moved ${json.moved} ${json.moved === 1 ? 'occupation' : 'occupations'}.`);
      setPicked(new Set());
      setTarget(UNPICKED);
    }
  }

  async function addCategory(force = false) {
    setError(''); setNote('');
    try {
      const json = await call('/api/work/categories', { method: 'POST', body: JSON.stringify({ name: newName, force }) });
      if (json.similar) { setSimilar(json.similar); return; }
      setNote(json.existing ? `"${json.category.name}" is already a category.` : `Added "${json.category.name}".`);
      setNewName(''); setSimilar(null);
      setBoard(await call('/api/work/categories/board'));
    } catch (err) { setError(err.message); }
  }

  const tick = (entry, on) => setPicked(prev => {
    const next = new Set(prev);
    if (on) next.add(keyOf(entry)); else next.delete(keyOf(entry));
    return next;
  });
  const tickAll = (entries, on) => setPicked(prev => {
    const next = new Set(prev);
    for (const e of entries) { if (on) next.add(keyOf(e)); else next.delete(keyOf(e)); }
    return next;
  });
  const toggle = id => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const words = filter.trim().toLowerCase();
  const matches = entries => (words
    ? entries.filter(e => `${e.name} ${e.title}`.toLowerCase().includes(words))
    : entries);

  const all = board?.categories || [];
  const shown = all
    .map(c => ({ ...c, entries: matches(c.occupations) }))
    .filter(c => (words ? c.entries.length : c.count || c.custom));
  const none = matches(board?.none || []);

  return (
    <div className="card">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="w-full flex items-center justify-between text-left">
        <span className="text-sm font-semibold text-church-navy">Categories</span>
        <span className="text-xs text-gray-400">{open ? 'Hide' : 'For the directory keeper'}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-gray-500">
            Every occupation and the category it is in. Tick any, anybody&apos;s, and move them. Members can add a category of their own on Work &amp; School; you can rename, merge or remove those. The built-in fields stay as they are.
          </p>
          {error && <p className="text-sm text-red-600">{error}</p>}
          {note && <p className="text-sm text-emerald-600" role="status">{note}</p>}
          {!board ? <p className="text-xs text-gray-400">Loading…</p> : (
            <>
              <div className="flex flex-wrap items-end gap-2">
                <label className="block flex-1 min-w-[10rem]">
                  <span className="block text-[11px] uppercase tracking-wide text-gray-400">Find a person or job</span>
                  <input type="search" className={`${field} w-full`} value={filter} onChange={e => setFilter(e.target.value)} />
                </label>
                <label className="block flex-1 min-w-[10rem]">
                  <span className="block text-[11px] uppercase tracking-wide text-gray-400">Add a category</span>
                  <input type="text" className={`${field} w-full`} value={newName} maxLength={40}
                    placeholder="e.g. Homeschool Co-op" onChange={e => { setNewName(e.target.value); setSimilar(null); }} />
                </label>
                <button type="button" className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50" disabled={!newName.trim()} onClick={() => addCategory()}>
                  Add
                </button>
              </div>
              {similar && (
                <p className="text-sm text-gray-600">
                  “{similar.name}” is already a category.{' '}
                  <button type="button" className="text-church-navy hover:underline" onClick={() => addCategory(true)}>
                    Add “{newName.trim()}” anyway
                  </button>
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-gray-50 px-3 py-2">
                <span className="text-sm text-gray-600">{picked.size} ticked</span>
                <span className="text-sm text-gray-600" aria-hidden="true">Move to</span>
                <select className={field} value={target} onChange={e => setTarget(e.target.value)} aria-label="Move to">
                  <option value={UNPICKED}>Choose…</option>
                  <option value={AUTOMATIC}>The category their job gives</option>
                  {all.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <button type="button" className="btn-primary text-xs" disabled={!picked.size || target === UNPICKED} onClick={move}>
                  Move
                </button>
              </div>

              <div className="space-y-1.5">
                {(none.length > 0 || !words) && (board.none.length > 0) && (
                  <Section title="No category" entries={none} names={names}
                    open={expanded.has('none') || !!words} onToggle={() => toggle('none')}
                    picked={picked} onTick={tick} onTickAll={tickAll} />
                )}
                {shown.map(c => (
                  <Section key={c.id} title={c.name} names={names}
                    badge={c.custom ? `Added by a member${c.created_by ? `: ${c.created_by}` : ''}` : ''}
                    entries={c.entries} open={expanded.has(c.id) || !!words} onToggle={() => toggle(c.id)}
                    picked={picked} onTick={tick} onTickAll={tickAll}>
                    {c.custom && !words && (
                      <CustomTools key={`${c.id}:${c.name}`} category={c} onChange={change}
                        others={all.filter(o => o.id !== c.id)} />
                    )}
                  </Section>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
