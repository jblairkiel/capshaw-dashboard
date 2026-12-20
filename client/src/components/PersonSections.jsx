import { useState } from 'react';

// One person's details as a short list of parts (photo, contact, work and
// school, birthday and anniversary, serving), each a single line saying what
// is filled in, that opens to its own form. Used on Settings for each person
// in the household and in the directory keeper's Edit Member box, so nobody
// faces every form at once.
//
// A part's form is drawn the first time it is opened and then kept, only
// hidden when closed, so closing a part never loses what was typed in it.

// ─── One part ─────────────────────────────────────────────────────────────────

function Chevron({ open }) {
  return (
    <svg
      className={`w-4 h-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
      fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
    </svg>
  );
}

function Part({ id, title, summary, empty, open, drawn, onToggle, children }) {
  const panel = `${id}-panel`;
  return (
    <div data-part={title}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panel}
        className="w-full flex items-center justify-between gap-3 py-3 px-3 text-left hover:bg-gray-50 rounded-lg min-h-[44px]"
      >
        <span className="min-w-0">
          <span className="block text-sm font-medium text-church-navy">{title}</span>
          <span className={`block text-xs truncate mt-0.5 ${summary ? 'text-gray-500' : 'text-gray-400 italic'}`}>
            {summary || empty}
          </span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0 text-xs text-gray-400">
          <span aria-hidden="true">{open ? 'Close' : 'Open'}</span>
          <Chevron open={open} />
        </span>
      </button>
      {drawn && (
        <div id={panel} role="region" aria-label={title} hidden={!open} className="px-3 pb-4 pt-1">
          {children}
        </div>
      )}
    </div>
  );
}

// `parts` is a list of { id, title, summary, empty, body } and `initial` the id
// of a part to start open, if any.
export default function PersonSections({ parts, initial = null, idPrefix = 'person' }) {
  const [open, setOpen] = useState(() => new Set(initial ? [initial] : []));
  const [drawn, setDrawn] = useState(() => new Set(initial ? [initial] : []));

  function toggle(id) {
    setDrawn(prev => (prev.has(id) ? prev : new Set(prev).add(id)));
    setOpen(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  return (
    <div className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
      {parts.filter(Boolean).map(p => (
        <Part
          key={p.id}
          id={`${idPrefix}-${p.id}`}
          title={p.title}
          summary={p.summary}
          empty={p.empty || 'Not filled in yet'}
          open={open.has(p.id)}
          drawn={drawn.has(p.id)}
          onToggle={() => toggle(p.id)}
        >
          {p.body}
        </Part>
      ))}
    </div>
  );
}
