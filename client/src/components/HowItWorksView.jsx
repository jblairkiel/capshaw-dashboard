import { useState, useEffect, useMemo, useRef } from 'react';
import { call } from '../lib/groups';
import { sectionText, searchTerms, matches, markTerms } from '../lib/howItWorksSearch';
import WorkflowChart from './WorkflowChart';

// ─── How It Works ──────────────────────────────────────────────────────────────
//
// The portal's documentation, written for the person using it. The words live
// on the server (server/lib/howItWorks.js), which sends each reader only what
// they may read — the admin sections never reach anybody else — and builds the
// PDF from the same sections, so the page and the download always agree.
//
// Keeping it current is a server change: see the note at the top of that file.
//
// The page is an outline: the basics first, then one part for each menu across
// the top of the portal, in the order the header shows them (the server sends
// the sections in that order, each with its menu, and the menus the reader
// has). The search bar at the top narrows the page to the sections that
// mention every word typed, and marks the words where they appear.

// Text with whatever was searched for marked.
function Marked({ text, terms }) {
  const pieces = markTerms(text, terms);
  if (!pieces.some(piece => piece.hit)) return text;
  return pieces.map((piece, i) =>
    piece.hit ? <mark key={i} className="bg-church-gold/30 text-inherit rounded-sm px-0.5">{piece.text}</mark> : <span key={i}>{piece.text}</span>);
}

// "**bold** and plain" → text with <strong>s.
function Rich({ text, terms = [] }) {
  return String(text || '').split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((part, i) =>
    part.startsWith('**')
      ? <strong key={i} className="text-church-navy"><Marked text={part.slice(2, -2)} terms={terms} /></strong>
      : <Marked key={i} text={part} terms={terms} />);
}

// Every box on a documentation chart is a real part of how it works, so they
// are all drawn as "done" rather than some looking not-yet-reached.
function Diagram({ chart }) {
  const visited = (chart.nodes || []).filter(n => n.kind === 'step').map(n => n.id);
  return <WorkflowChart chart={chart} visited={visited} legend={false} />;
}

function Block({ block, terms }) {
  if (block.p !== undefined) return <p className="text-sm text-gray-600 leading-relaxed"><Rich text={block.p} terms={terms} /></p>;
  if (block.list) {
    return (
      <ul className="list-disc pl-5 space-y-1.5 text-sm text-gray-600">
        {block.list.map((item, i) => <li key={i}><Rich text={item} terms={terms} /></li>)}
      </ul>
    );
  }
  if (block.steps) {
    return (
      <ol className="list-decimal pl-5 space-y-1.5 text-sm text-gray-600 marker:text-church-gold marker:font-semibold">
        {block.steps.map((item, i) => <li key={i}><Rich text={item} terms={terms} /></li>)}
      </ol>
    );
  }
  if (block.note) {
    return (
      <p className="text-sm text-gray-700 bg-church-cream/60 border-l-4 border-church-gold rounded-r-lg px-3 py-2">
        <Rich text={block.note} terms={terms} />
      </p>
    );
  }
  if (block.table) {
    return (
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm border-collapse min-w-[28rem]">
          <thead>
            <tr>{block.table.head.map(h => <th key={h} className="text-left text-xs font-semibold uppercase tracking-wide text-gray-500 border-b border-gray-200 px-2 py-1.5">{h}</th>)}</tr>
          </thead>
          <tbody>
            {block.table.rows.map((row, r) => (
              <tr key={r} className="border-b border-gray-100 align-top">
                {row.map((cell, c) => (
                  <td key={c} className={`px-2 py-1.5 ${c === 0 ? 'font-medium text-church-navy whitespace-nowrap sm:whitespace-normal' : 'text-gray-600'}`}><Rich text={cell} terms={terms} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (block.chart) return <Diagram chart={block.chart} />;
  if (block.workflow) {
    return (
      <>
        {block.intro && <p className="text-sm text-gray-600 leading-relaxed"><Rich text={block.intro} terms={terms} /></p>}
        <Diagram chart={block.chart} />
      </>
    );
  }
  return null;
}

const anchor = id => `how-${id}`;

function jumpTo(id) {
  document.getElementById(anchor(id))?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}

// The sections under each menu, in order, numbered for the outline: menus
// 1, 2, 3…, and the sections in each 1.1, 1.2…. A server that sends no menus
// (an older one, mid-deploy) gets everything in one part.
function outlineOf(data) {
  const menus = data.menus?.length ? data.menus : [{ id: null, label: 'Contents' }];
  const known = new Set(menus.map(m => m.id));
  const parts = menus.map((m, i) => ({
    ...m,
    number: `${i + 1}`,
    sections: data.sections.filter(s => (known.has(s.menu) ? s.menu : menus[0].id) === m.id),
  })).filter(p => p.sections.length);
  return parts.map(p => ({
    ...p,
    sections: p.sections.map((s, j) => ({ ...s, number: `${p.number}.${j + 1}`, text: sectionText(s, p.label) })),
  }));
}

function AdminBadge() {
  return <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-orange-100 text-orange-800">Admins only</span>;
}

function Contents({ outline, terms }) {
  return (
    <nav className="card" aria-label="Contents">
      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Contents</h2>
      <ol className="space-y-3">
        {outline.map(part => (
          <li key={part.id ?? 'all'}>
            <p className="text-sm font-semibold text-church-navy">
              <span className="text-church-gold mr-1.5" aria-hidden="true">{part.number}</span>
              <Marked text={part.label} terms={terms} />
            </p>
            <ol className="mt-1 ml-5 space-y-1 border-l border-gray-200 pl-3">
              {part.sections.map(s => (
                <li key={s.id} className="flex items-baseline gap-2">
                  <span className="text-xs text-gray-400 tabular-nums w-7 shrink-0" aria-hidden="true">{s.number}</span>
                  <a href={`#${anchor(s.id)}`} onClick={e => { e.preventDefault(); jumpTo(s.id); }}
                    className="text-sm text-church-navy hover:underline"><Marked text={s.title} terms={terms} /></a>
                  {s.audience === 'admins' && <AdminBadge />}
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function SearchBar({ query, setQuery, found, total, onFirst }) {
  const searching = query.trim() !== '';
  return (
    <div role="search" className="card py-3">
      <div className="relative">
        <svg aria-hidden="true" viewBox="0 0 20 20" className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="8.5" cy="8.5" r="5.5" /><path d="M13 13l4 4" strokeLinecap="round" />
        </svg>
        <input type="search" value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); onFirst(); }
            if (e.key === 'Escape') setQuery('');
          }}
          placeholder="Search How It Works, e.g. song leader reminder"
          aria-label="Search How It Works"
          className="w-full pl-9 pr-20 py-2 text-sm rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-church-gold" />
        {searching && (
          <button type="button" onClick={() => setQuery('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-0.5 text-xs rounded text-gray-500 hover:text-church-navy hover:bg-gray-100">
            Clear
          </button>
        )}
      </div>
      <p className="text-xs text-gray-500 mt-2" aria-live="polite">
        {searching
          ? (found
            ? `${found} of ${total} section${total === 1 ? '' : 's'} mention${found === 1 ? 's' : ''} that. Press Enter to jump to the first.`
            : 'Nothing here mentions that. Try fewer words, or another way of saying it.')
          : 'Type a word or two to find the part of the portal you are after.'}
      </p>
    </div>
  );
}

export default function HowItWorksView({ onTakeTour }) {
  const [data, setData]   = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const top = useRef(null);

  useEffect(() => {
    call('/api/how-it-works').then(setData).catch(e => setError(e.message));
  }, []);

  const outline = useMemo(() => (data ? outlineOf(data) : []), [data]);
  const terms = useMemo(() => searchTerms(query), [query]);
  const shown = useMemo(() => outline
    .map(part => ({ ...part, sections: part.sections.filter(s => matches(s.text, terms)) }))
    .filter(part => part.sections.length), [outline, terms]);
  const total = outline.reduce((n, p) => n + p.sections.length, 0);
  const found = shown.reduce((n, p) => n + p.sections.length, 0);

  return (
    <div className="max-w-3xl mx-auto space-y-6" ref={top}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-church-navy">How It Works</h1>
          <p className="text-sm text-gray-500 mt-1">
            What the portal does, where to find it, and who can change what.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {onTakeTour && (
            <button onClick={onTakeTour} data-tour="replay-tour"
              className="px-3 py-1.5 text-sm rounded-lg bg-church-navy text-white hover:bg-church-navy/90">
              Take the tour
            </button>
          )}
          {data && (
            <a href="/api/how-it-works/pdf" download
              className="px-3 py-1.5 text-sm rounded-lg border border-church-navy text-church-navy hover:bg-church-cream">
              Download PDF
            </a>
          )}
        </div>
      </div>

      {error && <div className="card text-sm text-red-600">{error}</div>}
      {!data && !error && <div className="card text-sm text-gray-400">Loading…</div>}

      {data && (
        <>
          <SearchBar query={query} setQuery={setQuery} found={found} total={total}
            onFirst={() => { const first = shown[0]?.sections[0]; if (first) jumpTo(first.id); }} />
          {data.admin && (
            <p className="text-xs text-gray-500">
              You are seeing the sections for admins as well, marked Admins only. Members do not see those, and their PDF leaves them out.
            </p>
          )}
          {shown.length > 0 && <Contents outline={shown} terms={terms} />}
          {shown.map(part => (
            <div key={part.id ?? 'all'} className="space-y-4">
              <h2 id={`how-part-${part.id ?? 'all'}`} className="flex items-baseline gap-2 text-lg font-semibold text-church-navy mt-2">
                <span className="text-church-gold" aria-hidden="true">{part.number}</span>
                <Marked text={part.label} terms={terms} />
              </h2>
              {part.sections.map(s => (
                <section key={s.id} id={anchor(s.id)} aria-labelledby={`${anchor(s.id)}-title`} className="card space-y-3 scroll-mt-4">
                  <div className="flex items-start justify-between gap-2">
                    <h3 id={`${anchor(s.id)}-title`} className="section-heading mb-0">
                      <span className="text-church-gold text-base mr-2 tabular-nums" aria-hidden="true">{s.number}</span>
                      <Marked text={s.title} terms={terms} />
                    </h3>
                    {s.audience === 'admins' && <AdminBadge />}
                  </div>
                  {s.blocks.map((b, j) => <Block key={j} block={b} terms={terms} />)}
                </section>
              ))}
            </div>
          ))}
          {query.trim() !== '' && found > 0 && (
            <div className="text-center">
              <button type="button" onClick={() => { setQuery(''); top.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }}
                className="text-sm text-church-navy hover:underline">
                Show every section again
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
