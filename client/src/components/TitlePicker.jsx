import { useState, useEffect, useRef, useId } from 'react';

// A search box over the job titles (kind 'occupation') or college majors
// (kind 'major') on the server (GET /api/work/titles). Typing offers up to
// eight suggestions; picking one stores its code. Anything typed and not picked
// is kept as typed, with no code.
//
// value is { title, code }; onChange gets the same shape.
export default function TitlePicker({ label, kind = 'occupation', value, onChange, placeholder, disabled }) {
  const [text, setText]       = useState(value.title || '');
  const [results, setResults] = useState([]);
  const [open, setOpen]       = useState(false);
  const [active, setActive]   = useState(-1);
  const listId = useId();
  const timer  = useRef(null);

  useEffect(() => { setText(value.title || ''); }, [value.title]);

  useEffect(() => () => clearTimeout(timer.current), []);

  function search(q) {
    clearTimeout(timer.current);
    if (!q.trim()) { setResults([]); return; }
    timer.current = setTimeout(async () => {
      try {
        const res  = await fetch(`/api/work/titles?kind=${kind}&q=${encodeURIComponent(q)}`, { credentials: 'include' });
        const json = await res.json();
        setResults(json.success ? json.results : []);
        setActive(-1);
      } catch { setResults([]); }
    }, 150);
  }

  function type(next) {
    setText(next);
    setOpen(true);
    onChange({ title: next, code: '' });
    search(next);
  }

  function pick(result) {
    setText(result.title);
    setOpen(false);
    setResults([]);
    onChange({ title: result.title, code: result.code });
  }

  function onKeyDown(e) {
    if (!open || !results.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(results.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(0, i - 1)); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(results[active]); }
    else if (e.key === 'Escape') setOpen(false);
  }

  const showList = open && results.length > 0;

  return (
    <label className="block relative">
      <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{label}</span>
      <input
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        className="mt-1 block w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-church-gold disabled:bg-gray-50"
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        onChange={e => type(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => text && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {value.title && !value.code && !showList && (
        <span className="text-[11px] text-gray-400">Saved as typed</span>
      )}
      {showList && (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg max-h-64 overflow-y-auto">
          {results.map((r, i) => (
            <li
              key={`${r.title}|${r.code}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={e => { e.preventDefault(); pick(r); }}
              className={`px-3 py-2 text-sm cursor-pointer ${i === active ? 'bg-church-gold/20' : 'hover:bg-gray-50'}`}
            >
              <span className="text-gray-800">{r.title}</span>
              <span className="block text-xs text-gray-400">
                {kind === 'major' ? r.family : [r.occupation !== r.title ? r.occupation : '', r.field].filter(Boolean).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </label>
  );
}
