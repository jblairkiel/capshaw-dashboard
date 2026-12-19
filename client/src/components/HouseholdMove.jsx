import { useState, useEffect, useRef, useCallback, useId } from 'react';
import Dialog from './Dialog';
import { contactInputProps } from '../lib/worship';

// Move household: a new address for everybody in a household at once
// (server/routes/householdAddress.js). The address is found with the lookup,
// which confirms it, or typed into the boxes below it when the lookup does
// not have it, which saves it exactly as typed.

const API = '/api/household-address';
const FIELDS = [
  { key: 'address', label: 'Street address', placeholder: '123 Main St', wide: true },
  { key: 'city',    label: 'City',           placeholder: 'Harvest' },
  { key: 'state',   label: 'State',          placeholder: 'AL' },
  { key: 'zip',     label: 'Zip',            placeholder: '35749' },
];
const EMPTY = { address: '', city: '', state: '', zip: '' };
// Wait for a pause in typing before asking for suggestions.
const PAUSE_MS = 350;
const MIN_QUERY = 4;

async function send(url, options) {
  const res  = await fetch(url, { credentials: 'include', ...options });
  const json = await res.json().catch(() => ({}));
  if (!json.success) {
    const err = new Error(json.error || 'Something went wrong');
    err.body = json;
    throw err;
  }
  return json;
}

const squash = s => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const sameFields = (a, b) => FIELDS.every(f => squash(a[f.key]) === squash(b[f.key]));
const oneLine = a => [a.address, a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');

function names(list) {
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

// How the address on file was set, in a line.
export function CheckNote({ check }) {
  if (!check) return null;
  return check.source === 'lookup'
    ? <span className="text-xs text-emerald-700">✓ Confirmed with the address lookup</span>
    : <span className="text-xs text-amber-700">Typed in by hand (the lookup didn&apos;t have it)</span>;
}

// ─── The address search ───────────────────────────────────────────────────────

function AddressSearch({ onPick, onNotice }) {
  const [query, setQuery]   = useState('');
  const [items, setItems]   = useState([]);
  const [active, setActive] = useState(-1);
  const [busy, setBusy]     = useState(false);
  const [open, setOpen]     = useState(false);
  const latest = useRef('');
  const listId = useId();

  useEffect(() => {
    const q = query.trim();
    latest.current = q;
    if (q.length < MIN_QUERY) { setItems([]); setActive(-1); return undefined; }
    const timer = setTimeout(async () => {
      try {
        const json = await send(`${API}/lookup?q=${encodeURIComponent(q)}`);
        if (latest.current !== q) return;
        setItems(json.suggestions || []);
        setActive(-1);
        setOpen(true);
      } catch {
        if (latest.current === q) setItems([]);
      }
    }, PAUSE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  async function pick(item) {
    setOpen(false);
    setItems([]);
    setQuery([item.main, item.secondary].filter(Boolean).join(', '));
    latest.current = '';
    setBusy(true);
    try {
      const { place } = await send(`${API}/lookup/place/${encodeURIComponent(item.placeId)}`);
      onPick(place);
    } catch (err) {
      onNotice(err.message);
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(e) {
    if (!open || !items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (i + 1) % items.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => (i <= 0 ? items.length - 1 : i - 1)); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(items[active]); }
    else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
  }

  const showList = open && query.trim().length >= MIN_QUERY;

  return (
    <div className="relative">
      <label className="block">
        <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">Find the new address</span>
        <input
          type="text"
          role="combobox"
          aria-expanded={showList && items.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          value={query}
          placeholder="Start typing the street address"
          onChange={e => { setQuery(e.target.value); setOpen(true); }}
          onKeyDown={onKeyDown}
          className="mt-1 block w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-church-gold"
        />
      </label>
      {busy && <p className="text-xs text-gray-400 mt-1">Getting the full address…</p>}
      {showList && items.length > 0 && (
        <ul id={listId} role="listbox" aria-label="Suggested addresses" className="absolute z-10 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden">
          {items.map((item, i) => (
            <li
              key={item.placeId}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={e => { e.preventDefault(); pick(item); }}
              className={`px-3 py-2 text-sm cursor-pointer ${i === active ? 'bg-church-gold/10' : 'hover:bg-gray-50'}`}
            >
              <span className="text-gray-800">{item.main}</span>
              {item.secondary && <span className="block text-xs text-gray-400">{item.secondary}</span>}
            </li>
          ))}
        </ul>
      )}
      {showList && !items.length && query.trim().length >= MIN_QUERY + 2 && (
        <p className="text-xs text-gray-400 mt-1">No suggestions yet. If it isn&apos;t found, type it in the boxes below.</p>
      )}
    </div>
  );
}

// ─── The dialog ───────────────────────────────────────────────────────────────

export function MoveHouseholdDialog({ personId, onClose, onMoved }) {
  const [info, setInfo]       = useState(null);
  const [error, setError]     = useState('');
  const [form, setForm]       = useState(EMPTY);
  const [picked, setPicked]   = useState(null);
  const [notice, setNotice]   = useState('');
  const [going, setGoing]     = useState(new Set());
  const [saving, setSaving]   = useState(false);
  const [joining, setJoining] = useState(null);

  useEffect(() => {
    let live = true;
    send(`${API}/${personId}`)
      .then(json => { if (!live) return; setInfo(json); setGoing(new Set(json.members.map(m => m.id))); })
      .catch(err => { if (live) setError(err.message); });
    return () => { live = false; };
  }, [personId]);

  const confirmed = !!picked && sameFields(picked, form);
  const everyone = info ? info.members.length === going.size : true;

  function onPick(place) {
    setForm({ address: place.address, city: place.city, state: place.state, zip: place.zip });
    setJoining(null);
    if (place.complete) { setPicked(place); setNotice(''); }
    else {
      setPicked(null);
      setNotice('The lookup found the street but not the house. Add the house number below, and it will be saved as typed.');
    }
  }

  function toggle(id) {
    setGoing(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setJoining(null);
  }

  async function save(e, confirmJoin = false) {
    e?.preventDefault();
    setSaving(true); setError('');
    try {
      const body = { ...form };
      if (confirmed) body.placeId = picked.placeId;
      if (!everyone) body.memberIds = [...going];
      if (confirmJoin) body.confirmJoin = true;
      const json = await send(`${API}/${personId}/move`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(body),
      });
      onMoved?.(json);
      onClose();
    } catch (err) {
      if (err.body?.code === 'joins_household') setJoining(err.body.names || []);
      else setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const movingNames = info ? info.members.filter(m => going.has(m.id)).map(m => m.name) : [];

  return (
    <Dialog title="Move household" subtitle="A new address for everyone who is moving, in one step" onClose={onClose} width="max-w-lg">
      {!info && !error && <p className="text-sm text-gray-400">Loading…</p>}
      {!info && error && <p className="text-sm text-red-600">{error}</p>}
      {info && (
        <form onSubmit={save} className="space-y-4">
          <div className="text-sm">
            <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">Moving from</span>
            <p className="text-gray-700">{oneLine(info.current) || 'No address on file'}</p>
          </div>

          {info.members.length > 1 && (
            <fieldset>
              <legend className="text-xs font-medium text-gray-500 uppercase tracking-wide">Who is moving</legend>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {info.members.map(m => (
                  <label key={m.id} className="flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={going.has(m.id)} onChange={() => toggle(m.id)} />
                    {m.name}
                  </label>
                ))}
              </div>
              {!everyone && going.size > 0 && (
                <p className="text-xs text-gray-400 mt-1">Anyone not ticked stays at the old address.</p>
              )}
            </fieldset>
          )}

          {info.lookup ? (
            <AddressSearch onPick={onPick} onNotice={setNotice} />
          ) : (
            <p className="text-xs text-gray-400">The address lookup isn&apos;t set up, so type the new address below.</p>
          )}

          <div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {FIELDS.map(f => (
                <label key={f.key} className={f.wide ? 'block col-span-2 sm:col-span-4' : (f.key === 'city' ? 'block col-span-2' : 'block')}>
                  <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{f.label}</span>
                  <input
                    {...contactInputProps(f.key)}
                    value={form[f.key]}
                    placeholder={f.placeholder}
                    onChange={e => { setForm(p => ({ ...p, [f.key]: e.target.value })); setJoining(null); }}
                    className="mt-1 block w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-church-gold"
                  />
                </label>
              ))}
            </div>
            <p className="mt-1">
              {confirmed
                ? <span className="text-xs text-emerald-700">✓ Confirmed with the address lookup</span>
                : form.address.trim()
                  ? <span className="text-xs text-amber-700">Not from the lookup, so it will be saved exactly as typed.</span>
                  : info.lookup && <span className="text-xs text-gray-400">Can&apos;t find it? Type the address in these boxes instead.</span>}
            </p>
            {notice && <p className="text-xs text-amber-700 mt-1">{notice}</p>}
          </div>

          {joining && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 space-y-2">
              <p>
                {names(joining)} already {joining.length === 1 ? 'lives' : 'live'} at that address. Moving there puts
                everyone at it in one household, sharing the family photo and each other&apos;s details.
              </p>
              <button type="button" disabled={saving} onClick={() => save(null, true)} className="btn-primary text-sm disabled:opacity-50">
                Move in together
              </button>
            </div>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={saving || !form.address.trim() || !going.size || !!joining} className="btn-primary text-sm disabled:opacity-50">
              {saving ? 'Moving…' : going.size === 1 ? `Move ${movingNames[0]}` : `Move ${going.size} people`}
            </button>
            <button type="button" onClick={onClose} className="text-sm text-gray-500 hover:text-church-navy">Cancel</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

// ─── On My Household ──────────────────────────────────────────────────────────

// The household's address, how it was set, and Move household.
export function HouseholdAddressCard({ personId, canEdit, onMoved }) {
  const [info, setInfo] = useState(null);
  const [open, setOpen] = useState(false);
  const [moved, setMoved] = useState('');

  const load = useCallback(() => {
    send(`${API}/${personId}`).then(json => setInfo(json.current ? json : null)).catch(() => setInfo(null));
  }, [personId]);

  useEffect(() => { if (canEdit) load(); }, [canEdit, load]);

  if (!canEdit || !info) return null;
  const where = oneLine(info.current);

  return (
    <div className="card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-church-navy">Our address</h3>
          <p className="text-sm text-gray-700 mt-0.5">{where || 'No address on file yet'}</p>
          <CheckNote check={info.check} />
        </div>
        <button type="button" onClick={() => { setOpen(true); setMoved(''); }} className="btn-primary text-sm shrink-0">
          Move household
        </button>
      </div>
      {moved && <p className="text-xs text-emerald-700 mt-2">{moved}</p>}
      {open && (
        <MoveHouseholdDialog
          personId={personId}
          onClose={() => setOpen(false)}
          onMoved={json => {
            load();
            setMoved(json.source === 'lookup'
              ? 'Moved. The new address was confirmed with the address lookup.'
              : 'Moved. The new address was saved exactly as typed.');
            onMoved?.(json);
          }}
        />
      )}
    </div>
  );
}
