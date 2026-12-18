import { useState } from 'react';

// The category one occupation is filed under in Find by work. Left on
// automatic, a job picked from the list goes in its own field and a job kept
// as typed goes in none. "+ Add a new category" makes one on the spot
// (POST /api/work/categories); a name a letter or two away from one already
// there asks "Did you mean…?" first, and the same name picks the one there.
//
// categories is the list from GET /api/work/categories; onCategories gets the
// new list after one is added.

const NEW = '__new__';
const input = 'mt-1 block w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-church-gold disabled:bg-gray-50';

export default function CategoryPicker({ label = 'Category', code = '', value = '', onChange, categories, onCategories, disabled }) {
  const [adding, setAdding]   = useState(false);
  const [name, setName]       = useState('');
  const [similar, setSimilar] = useState(null);
  const [busy, setBusy]       = useState(false);
  const [error, setError]     = useState('');

  const list    = categories || [];
  const auto    = code ? list.find(c => c.id === code.slice(0, 2)) : null;
  const fields  = list.filter(c => !c.custom);
  const added   = list.filter(c => c.custom);

  function close() {
    setAdding(false); setName(''); setSimilar(null); setError('');
  }

  async function add(force = false) {
    setBusy(true); setError('');
    try {
      const res  = await fetch('/api/work/categories', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, force }),
      });
      const json = await res.json().catch(() => ({}));
      if (!json.success) throw new Error(json.error || 'Could not add the category');
      if (json.categories) onCategories?.(json.categories);
      if (json.similar) { setSimilar(json.similar); return; }
      onChange(json.category.id);
      close();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  function pickOption(id) {
    if (id === NEW) { setAdding(true); return; }
    close();
    onChange(id);
  }

  function use(id) {
    onChange(id);
    close();
  }

  return (
    <div className="space-y-2">
      <label className="block">
        <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{label}</span>
        <select className={input} value={adding ? NEW : value} disabled={disabled}
          onChange={e => pickOption(e.target.value)}>
          <option value="">{auto ? `Automatic: ${auto.name}` : 'No category'}</option>
          <optgroup label="Fields">
            {fields.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </optgroup>
          {added.length > 0 && (
            <optgroup label="Added by members">
              {added.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </optgroup>
          )}
          {!disabled && <option value={NEW}>+ Add a new category…</option>}
        </select>
      </label>

      {adding && (
        <div className="rounded-lg border border-gray-100 bg-gray-50 p-2 space-y-2">
          <div className="flex items-end gap-2">
            <label className="block flex-1">
              <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">New category</span>
              <input type="text" className={input} value={name} maxLength={40} autoFocus
                placeholder="e.g. Homeschool Co-op"
                onChange={e => { setName(e.target.value); setSimilar(null); }}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (name.trim()) add(); } }} />
            </label>
            <button type="button" className="btn-primary text-xs mb-0.5" disabled={busy || !name.trim()} onClick={() => add()}>
              Add
            </button>
            <button type="button" className="text-xs text-gray-400 hover:text-gray-600 mb-2" onClick={close}>
              Cancel
            </button>
          </div>
          {similar && (
            <div className="text-sm text-gray-600 space-y-1" role="status">
              <p>Did you mean “{similar.name}”? It is already a category.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-primary text-xs" onClick={() => use(similar.id)}>
                  Use “{similar.name}”
                </button>
                <button type="button" className="text-xs text-church-navy hover:underline" disabled={busy} onClick={() => add(true)}>
                  Add “{name.trim()}” anyway
                </button>
              </div>
            </div>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
          <p className="text-[11px] text-gray-400">Everybody can pick a category once it is added. Whoever looks after the directory can rename or merge it.</p>
        </div>
      )}
    </div>
  );
}
