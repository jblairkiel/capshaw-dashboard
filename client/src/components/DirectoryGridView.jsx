import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Dialog from './Dialog';
import { useIsPhone } from '../lib/useMediaQuery';
import {
  keyOf, valueOf, stage, changesFrom, pasteEdits, fillDownEdits, visibleRows,
  display, rangeIds, loadColumns, saveColumns, lastEmailedText,
} from '../lib/directoryGrid';

// ─── Member Directory → Data validation ──────────────────────────────────────
//
// For whoever looks after the directory: everybody's details in one grid, to
// edit many people at once, and a tab for each validation report (No
// birthdate, No phone, …) listing who is missing something. Edits are staged
// in yellow and sent together after a review; the last save can be undone.
// The rules are the server's (server/lib/directoryGrid.js).

const API = '/api/directory-grid';
const PAGE = 100;

async function send(url, method, body) {
  const res = await fetch(url, {
    method, credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export default function DirectoryGridView() {
  const isPhone = useIsPhone();
  const [data,     setData]     = useState(null);
  const [error,    setError]    = useState('');
  const [tab,      setTab]      = useState('all');
  const [search,   setSearch]   = useState('');
  const [withVariant, setWithVariant] = useState(false);
  const [showMarked,  setShowMarked]  = useState(false);
  const [chosen,   setChosen]   = useState(() => loadColumns());
  const [chooser,  setChooser]  = useState(false);
  const [staged,   setStaged]   = useState({});
  const [selected, setSelected] = useState(() => new Set());
  const lastClicked = useRef(null);
  const [bulkField, setBulkField] = useState('');
  const [bulkValue, setBulkValue] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [saving,   setSaving]   = useState(false);
  const [problems, setProblems] = useState([]);
  const [notice,   setNotice]   = useState(null);
  const [marking,  setMarking]  = useState(null);
  const [limit,    setLimit]    = useState(PAGE);
  const [emailing, setEmailing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(API, { credentials: 'include' });
      const j = await res.json();
      if (!j.success) throw new Error(j.error);
      setData(j);
      setError('');
    } catch (err) { setError(err.message || 'The grid could not be loaded'); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const stagedCount = Object.keys(staged).length;

  // Unsaved edits are lost on leaving, so the browser asks first.
  useEffect(() => {
    if (!stagedCount) return undefined;
    const warn = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [stagedCount]);

  const report = data?.reports.find(r => r.id === tab) || null;
  const byKey = useMemo(() => new Map((data?.columns || []).map(c => [c.key, c])), [data]);
  const shownColumns = (report ? ['name', ...report.focus] : ['name', ...chosen])
    .map(k => byKey.get(k)).filter(Boolean);
  const rows = data ? visibleRows(data.rows, { report, withVariant, showMarked, search }) : [];
  const pageRows = rows.slice(0, limit);
  const problemAt = new Map(problems.filter(p => p.id).map(p => [keyOf(p.id, p.field), p.error]));

  if (error && !data) return <p className="text-sm text-red-600">{error}</p>;
  if (!data) return <p className="text-sm text-gray-400">Loading the grid…</p>;

  if (isPhone) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-500">Data validation needs a wider screen to edit. Here is what each report counts.</p>
        <ul className="divide-y divide-gray-100 text-sm">
          {data.reports.map(r => (
            <li key={r.id} className="flex justify-between py-2">
              <span>{r.label}</span>
              <span className="text-gray-500">{data.counts.find(c => c.id === r.id).count}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  function edit(edits) {
    setStaged(prev => stage(prev, data.rows, data.columns, edits));
  }

  function pickTab(id) {
    setTab(id); setSelected(new Set()); setWithVariant(false); setShowMarked(false); setLimit(PAGE); setMarking(null);
  }

  function toggleRow(id, shift) {
    const from = lastClicked.current;
    setSelected(prev => {
      const next = new Set(prev);
      const ids = shift && from !== null ? rangeIds(rows, from, id) : [id];
      const on = !prev.has(id);
      ids.forEach(i => (on ? next.add(i) : next.delete(i)));
      return next;
    });
    lastClicked.current = id;
  }

  function toggleAll() {
    setSelected(prev => (prev.size === pageRows.length ? new Set() : new Set(pageRows.map(r => r.id))));
  }

  function onPaste(e, rowIndex, colIndex) {
    const text = e.clipboardData.getData('text');
    if (!/[\t\n]/.test(text)) return;
    e.preventDefault();
    edit(pasteEdits(text, pageRows, shownColumns, rowIndex, colIndex));
  }

  function applyBulk() {
    edit([...selected].map(id => ({ id, field: bulkField, value: bulkValue })));
  }

  function fillDown() {
    edit(fillDownEdits(staged, pageRows, selected, bulkField));
  }

  function toggleColumn(key) {
    const next = chosen.includes(key) ? chosen.filter(k => k !== key) : [...chosen, key];
    setChosen(next);
    saveColumns(next);
  }

  async function save() {
    setSaving(true);
    try {
      const j = await send(`${API}/changes`, 'POST', { changes: changesFrom(staged, data.rows).map(({ id, field, from, to }) => ({ id, field, from, to })) });
      setReviewing(false);
      if (!j.success) {
        setProblems(j.errors?.length ? j.errors : [{ error: j.error }]);
        setNotice({ tone: 'bad', text: 'Nothing was saved. Fix the cells outlined in red, then save again.' });
        return;
      }
      setStaged({}); setProblems([]); setSelected(new Set());
      setNotice({ tone: 'good', text: `Saved ${plural(j.saved, 'change', 'changes')}.`, conflicts: j.conflicts });
      await load();
    } catch (err) {
      setNotice({ tone: 'bad', text: `Nothing was saved: ${err.message}` });
    } finally { setSaving(false); }
  }

  async function undo(saveId) {
    const j = await send(`${API}/saves/${saveId}/undo`, 'POST');
    if (!j.success) { setNotice({ tone: 'bad', text: j.error }); return; }
    setNotice(j.nothingToUndo
      ? { tone: 'bad', text: 'Nothing was put back: every one of those cells was changed again since.', conflicts: j.conflicts }
      : { tone: 'good', text: `Put back ${plural(j.saved, 'change', 'changes')}.`, conflicts: j.conflicts });
    await load();
  }

  async function mark(row) {
    const j = await send(`${API}/waivers`, 'PUT', { id: row.id, report: report.id, reason: marking.reason });
    if (!j.success) { setNotice({ tone: 'bad', text: j.error }); return; }
    setMarking(null);
    await load();
  }

  async function unmark(row) {
    const j = await send(`${API}/waivers`, 'DELETE', { id: row.id, report: report.id });
    if (!j.success) { setNotice({ tone: 'bad', text: j.error }); return; }
    await load();
  }

  const lastSave = data.saves.find(s => !s.undone && !s.undo_of);
  const editableShown = shownColumns.filter(c => c.editable && c.key !== 'name');
  const bulkColumn = byKey.get(bulkField);
  const countOf = id => data.counts.find(c => c.id === id);
  const review = changesFrom(staged, data.rows);

  function cell(row, col, rowIndex, colIndex) {
    const key = keyOf(row.id, col.key);
    const value = valueOf(staged, row, col.key);
    const label = `${col.label} for ${row.name}`;
    const look = `${key in staged ? 'bg-yellow-100' : 'bg-transparent'} ${problemAt.has(key) ? 'ring-1 ring-red-500' : ''}`;
    if (!col.editable) return <span>{display(col, value)}</span>;
    if (col.kind === 'tick') {
      return <input type="checkbox" aria-label={label} checked={!!value} className={look}
        onChange={e => edit([{ id: row.id, field: col.key, value: e.target.checked }])} />;
    }
    if (col.kind === 'select') {
      return (
        <select aria-label={label} value={value ?? ''} className={`text-sm border-0 rounded ${look}`}
          onChange={e => edit([{ id: row.id, field: col.key, value: e.target.value }])}>
          {col.options.map(([k, l]) => <option key={k} value={k}>{l || '—'}</option>)}
        </select>
      );
    }
    return (
      <input aria-label={label} value={value ?? ''} title={problemAt.get(key)}
        placeholder={col.kind === 'date' ? 'M/D/YYYY' : ''}
        className={`w-full min-w-[7rem] text-sm px-1 py-0.5 rounded border border-transparent focus:border-church-gold ${look}`}
        onChange={e => edit([{ id: row.id, field: col.key, value: e.target.value }])}
        onPaste={e => onPaste(e, rowIndex, colIndex)} />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex gap-1 flex-wrap" role="tablist" aria-label="Reports">
        {[{ id: 'all', label: 'All people' }, ...data.reports].map(r => {
          const count = r.id === 'all' ? data.total : countOf(r.id).count;
          return (
            <button key={r.id} role="tab" aria-selected={tab === r.id} onClick={() => pickTab(r.id)}
              className={`px-2.5 py-1 rounded-full text-xs border ${tab === r.id ? 'bg-church-navy text-white border-church-navy' : 'border-gray-300 text-gray-600 hover:border-church-navy'}`}>
              {r.label} <span className="ml-1 opacity-70">{count}</span>
            </button>
          );
        })}
      </div>

      {report && (
        <div className="text-sm text-gray-600 space-y-1">
          <p>{report.rule}</p>
          <div className="flex gap-4 flex-wrap text-xs">
            {report.variant && (
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={withVariant} onChange={e => setWithVariant(e.target.checked)} />
                {report.variant.label} ({countOf(report.id).variant})
              </label>
            )}
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={showMarked} onChange={e => setShowMarked(e.target.checked)} />
              Show people marked not applicable ({countOf(report.id).waived})
            </label>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 flex-wrap">
        <input value={search} onChange={e => { setSearch(e.target.value); setLimit(PAGE); }} placeholder="Search names, email, phone, address"
          aria-label="Search the grid" className="input-field text-sm max-w-xs" />
        {!report && (
          <button onClick={() => setChooser(c => !c)} className="btn-secondary text-sm">Columns</button>
        )}
        <a href={`${API}/export/${tab}${withVariant ? '?variant=1' : ''}`} className="btn-secondary text-sm">Download</a>
        {lastSave && (
          <button onClick={() => undo(lastSave.id)} className="btn-secondary text-sm" title={`${lastSave.by}: ${lastSave.summary}`}>
            Undo last save
          </button>
        )}
        <button onClick={() => setEmailing(true)} className="btn-secondary text-sm">Email members to update</button>
        <span className="flex-1" />
        {stagedCount > 0 && (
          <>
            <button onClick={() => { setStaged({}); setProblems([]); }} className="btn-secondary text-sm">Discard changes</button>
            <button onClick={() => setReviewing(true)} className="btn-primary text-sm">Review and save ({stagedCount})</button>
          </>
        )}
      </div>

      <p className="text-xs text-gray-500">{lastEmailedText(data.lastUpdateEmail)}</p>

      {chooser && !report && (
        <fieldset className="flex flex-wrap gap-3 text-xs border border-gray-200 rounded-lg p-2">
          <legend className="px-1 text-gray-500">Columns to show</legend>
          {data.columns.filter(c => c.key !== 'name').map(c => (
            <label key={c.key} className="flex items-center gap-1">
              <input type="checkbox" checked={chosen.includes(c.key)} onChange={() => toggleColumn(c.key)} />
              {c.label}
            </label>
          ))}
        </fieldset>
      )}

      {notice && (
        <div role="status" className={`text-sm rounded-lg px-3 py-2 ${notice.tone === 'good' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
          <p>{notice.text}</p>
          {notice.conflicts?.length > 0 && (
            <>
              <p className="mt-1">Somebody changed these since the grid was loaded, so they were left as they are now:</p>
              <ul className="list-disc ml-5">
                {notice.conflicts.map(c => (
                  <li key={keyOf(c.id, c.field)}>{c.name}, {byKey.get(c.field)?.label || c.field}: now “{String(c.now ?? '')}”</li>
                ))}
              </ul>
            </>
          )}
          {problems.length > 0 && (
            <ul className="list-disc ml-5 mt-1">
              {problems.map((p, i) => <li key={i}>{p.name ? `${p.name}: ` : ''}{p.error}</li>)}
            </ul>
          )}
        </div>
      )}

      {selected.size > 0 && editableShown.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap text-sm bg-gray-50 rounded-lg px-3 py-2">
          <span>{plural(selected.size, 'person', 'people')} selected.</span>
          <label className="flex items-center gap-1">Set
            <select aria-label="Column to set" value={bulkField} onChange={e => { setBulkField(e.target.value); setBulkValue(''); }} className="text-sm border rounded">
              <option value="">Pick a column</option>
              {editableShown.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
          {bulkColumn && (
            <>
              to
              {bulkColumn.options ? (
                <select aria-label="Value to set" value={bulkValue} onChange={e => setBulkValue(e.target.value)} className="text-sm border rounded">
                  {bulkColumn.options.map(([k, l]) => <option key={k} value={k}>{l || '—'}</option>)}
                </select>
              ) : bulkColumn.kind === 'tick' ? (
                <select aria-label="Value to set" value={bulkValue} onChange={e => setBulkValue(e.target.value)} className="text-sm border rounded">
                  <option value="">No</option><option value="yes">Yes</option>
                </select>
              ) : (
                <input aria-label="Value to set" value={bulkValue} onChange={e => setBulkValue(e.target.value)} className="text-sm border rounded px-1" />
              )}
              <button onClick={applyBulk} className="btn-secondary text-sm">Set for selected</button>
              <button onClick={fillDown} className="btn-secondary text-sm" disabled={selected.size < 2}>Fill down from the first</button>
            </>
          )}
        </div>
      )}

      <div className="overflow-x-auto border border-gray-200 rounded-lg">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500">
            <tr>
              <th className="px-2 py-1.5">
                <input type="checkbox" aria-label="Select everyone shown" checked={pageRows.length > 0 && selected.size === pageRows.length} onChange={toggleAll} />
              </th>
              {shownColumns.map(c => <th key={c.key} className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{c.label}</th>)}
              {report && <th className="px-2 py-1.5 text-left font-medium">Not applicable</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {pageRows.map((row, rowIndex) => (
              <tr key={row.id} className={selected.has(row.id) ? 'bg-blue-50' : ''}>
                <td className="px-2 py-1">
                  <input type="checkbox" aria-label={`Select ${row.name}`} checked={selected.has(row.id)}
                    onChange={() => {}} onClick={e => toggleRow(row.id, e.shiftKey)} />
                </td>
                {shownColumns.map((col, colIndex) => (
                  <td key={col.key} className="px-1 py-0.5 whitespace-nowrap">{cell(row, col, rowIndex, colIndex)}</td>
                ))}
                {report && (
                  <td className="px-2 py-1 text-xs">
                    {row.waived[report.id] ? (
                      <span>
                        {row.waived[report.id].reason}{' '}
                        <button onClick={() => unmark(row)} className="text-church-navy underline">Put back</button>
                      </span>
                    ) : marking?.id === row.id ? (
                      <span className="flex gap-1">
                        <input aria-label={`Why it does not apply to ${row.name}`} value={marking.reason} autoFocus
                          onChange={e => setMarking({ id: row.id, reason: e.target.value })} className="border rounded px-1 text-xs" />
                        <button onClick={() => mark(row)} className="text-church-navy underline">Mark</button>
                        <button onClick={() => setMarking(null)} className="text-gray-500 underline">Cancel</button>
                      </span>
                    ) : (
                      <button onClick={() => setMarking({ id: row.id, reason: '' })} className="text-gray-500 underline">Not applicable</button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="text-sm text-gray-500 p-3">{report ? 'Nobody is missing this. ' : 'Nobody matches the search.'}</p>
        )}
      </div>
      {rows.length > limit && (
        <button onClick={() => setLimit(l => l + PAGE)} className="btn-secondary text-sm">
          Show more ({rows.length - limit} left)
        </button>
      )}

      {emailing && (
        <UpdateEmailDialog
          report={report}
          onClose={() => setEmailing(false)}
          onSent={j => {
            setEmailing(false);
            setData(d => ({ ...d, lastUpdateEmail: j.send }));
            setNotice({ tone: 'good', text: `Queued the email to ${plural(j.queued, 'address', 'addresses')}${j.send.testMode ? ', in test mode' : ''}.` });
          }}
        />
      )}

      {reviewing && (
        <Dialog title="Review changes" subtitle={plural(review.length, 'change', 'changes')} onClose={() => setReviewing(false)}>
          <table className="w-full text-sm mb-4">
            <thead className="text-xs text-gray-500"><tr><th className="text-left">Person</th><th className="text-left">Column</th><th className="text-left">From</th><th className="text-left">To</th></tr></thead>
            <tbody>
              {review.map(c => {
                const col = byKey.get(c.field);
                return (
                  <tr key={keyOf(c.id, c.field)}>
                    <td>{c.name}</td><td>{col.label}</td>
                    <td className="text-gray-400">{display(col, c.from) || '(blank)'}</td>
                    <td>{display(col, c.to) || '(blank)'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex justify-end gap-2">
            <button onClick={() => setReviewing(false)} className="btn-secondary text-sm">Keep editing</button>
            <button onClick={save} disabled={saving} className="btn-primary text-sm">
              {saving ? 'Saving…' : `Save ${plural(review.length, 'change', 'changes')}`}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

// The "please check your details" email: who it would reach, an optional note,
// the email itself, and when it last went out. On a report tab it can go to
// just the people on that report.
function UpdateEmailDialog({ report, onClose, onSent }) {
  const [scope,   setScope]   = useState(report ? report.id : '');
  const [note,    setNote]    = useState('');
  const [preview, setPreview] = useState(null);
  const [error,   setError]   = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let live = true;
    setPreview(null);
    fetch(`${API}/update-email?report=${encodeURIComponent(scope)}`, { credentials: 'include' })
      .then(r => r.json())
      .then(j => { if (!live) return; if (j.success) { setPreview(j); setError(''); } else setError(j.error); })
      .catch(err => { if (live) setError(err.message || 'Could not count who it would reach'); });
    return () => { live = false; };
  }, [scope]);

  async function sendIt() {
    setSending(true);
    try {
      const j = await send(`${API}/update-email`, 'POST', { report: scope, note });
      if (!j.success) throw new Error(j.error);
      onSent(j);
    } catch (err) {
      setError(err.message || 'The email was not sent');
      setSending(false);
    }
  }

  const n = preview?.addresses || 0;
  return (
    <Dialog title="Email members to update their details" onClose={onClose}>
      <div className="space-y-3 text-sm">
        <fieldset className="space-y-1">
          <legend className="text-xs text-gray-500">Send to</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="update-scope" checked={scope === ''} onChange={() => setScope('')} />
            Everyone in the directory
          </label>
          {report && (
            <label className="flex items-center gap-2">
              <input type="radio" name="update-scope" checked={scope === report.id} onChange={() => setScope(report.id)} />
              Only the people on {report.label}
            </label>
          )}
        </fieldset>

        {preview ? (
          <div className="space-y-1">
            <p>It goes to {plural(preview.addresses, 'address', 'addresses')}, for {plural(preview.people, 'person', 'people')}. A household that shares an address gets one email.</p>
            {preview.noEmail > 0 && (
              <p className="text-gray-500">{plural(preview.noEmail, 'person has', 'people have')} no email address and will not get it.</p>
            )}
            {preview.testMode && (
              <p className="text-amber-700">Test mode is on, so every copy goes to the test address instead of to members.</p>
            )}
            <p className="text-gray-500">{lastEmailedText(preview.last)}.</p>
          </div>
        ) : !error && <p className="text-gray-400">Counting who it would reach…</p>}

        <label className="block">
          <span className="text-xs text-gray-500">A note at the top (optional)</span>
          <textarea value={note} onChange={e => setNote(e.target.value)} rows={3} maxLength={1000} className="input-field w-full text-sm" />
        </label>

        {preview?.sample && (
          <details>
            <summary className="cursor-pointer text-xs text-gray-500">See the email</summary>
            <p className="mt-1 text-xs font-medium">{preview.sample.subject}</p>
            <pre className="mt-1 whitespace-pre-wrap text-xs bg-gray-50 rounded p-2">{note.trim() ? `${note.trim()}\n\n` : ''}{preview.sample.body}</pre>
          </details>
        )}

        {error && <p className="text-red-600">{error}</p>}

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="btn-secondary text-sm">Cancel</button>
          <button onClick={sendIt} disabled={!n || sending} className="btn-primary text-sm">
            {sending ? 'Sending…' : `Send to ${plural(n, 'address', 'addresses')}`}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
