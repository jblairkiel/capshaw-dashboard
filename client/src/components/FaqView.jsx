import { useState, useEffect, useMemo } from 'react';
import { call } from '../lib/groups';
import { sectionText, searchTerms, matches } from '../lib/howItWorksSearch';
import { Marked, Block } from './DocBlocks';

// ─── FAQ's ────────────────────────────────────────────────────────────────────
//
// The first tab of FAQ's/How it works: the questions members ask most, each
// one opening to its answer, grouped by topic. The words live on the server
// (server/lib/faq.js), which sends each reader only the questions they may
// read, the same way How It Works does.
//
// The search bar narrows the list to the questions that mention every word
// typed, in the question or the answer, opens them, and marks the words.

const anchor = id => `faq-${id}`;
const topicAnchor = id => `faq-topic-${id}`;

function jumpTo(id) {
  document.getElementById(id)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}

function SearchBar({ query, setQuery, found, total }) {
  const searching = query.trim() !== '';
  return (
    <div role="search" className="card py-3">
      <div className="relative">
        <svg aria-hidden="true" viewBox="0 0 20 20" className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="8.5" cy="8.5" r="5.5" /><path d="M13 13l4 4" strokeLinecap="round" />
        </svg>
        <input type="search" value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape') setQuery(''); }}
          placeholder="Search the FAQ's, e.g. password or map"
          aria-label="Search the FAQ's"
          className="w-full pl-9 pr-20 py-2 text-base sm:text-sm rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-church-gold" />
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
            ? `${found} of ${total} question${total === 1 ? '' : 's'} mention${found === 1 ? 's' : ''} that.`
            : 'No question mentions that. Try fewer words, or look on the How it works tab.')
          : 'Type a word or two, or open any question below.'}
      </p>
    </div>
  );
}

function AdminBadge() {
  return <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-orange-100 text-orange-800">Admins only</span>;
}

function Question({ faq, open, onToggle, terms }) {
  const panel = `${anchor(faq.id)}-answer`;
  return (
    <div id={anchor(faq.id)} className="border-b border-gray-100 last:border-b-0 scroll-mt-4">
      <h3 className="m-0">
        <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={panel}
          className="w-full flex items-start justify-between gap-3 py-3 text-left text-sm font-semibold text-church-navy hover:text-church-gold min-h-[44px]">
          <span className="min-w-0"><Marked text={faq.q} terms={terms} /></span>
          <span className="flex items-center gap-2 shrink-0">
            {faq.audience === 'admins' && <AdminBadge />}
            <svg aria-hidden="true" viewBox="0 0 24 24" className={`w-4 h-4 mt-0.5 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M19 9l-7 7-7-7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </button>
      </h3>
      {open && (
        <div id={panel} className="pb-4 space-y-3">
          {faq.blocks.map((b, i) => <Block key={i} block={b} terms={terms} />)}
        </div>
      )}
    </div>
  );
}

export default function FaqView() {
  const [data, setData]   = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  // The questions opened by hand, and, while searching, the matches closed by
  // hand (every match starts open, and a new search opens them all again).
  const [opened, setOpened] = useState(() => new Set());
  const [shut, setShut]     = useState(() => new Set());
  const search = q => { setQuery(q); setShut(new Set()); };

  useEffect(() => {
    call('/api/how-it-works/faq').then(setData).catch(e => setError(e.message));
  }, []);

  const topics = useMemo(() => {
    if (!data) return [];
    const list = data.topics?.length ? data.topics : [{ id: null, label: 'Questions' }];
    const known = new Set(list.map(t => t.id));
    return list.map(t => ({
      ...t,
      faqs: data.faqs
        .filter(f => (known.has(f.topic) ? f.topic : list[0].id) === t.id)
        .map(f => ({ ...f, text: sectionText({ title: f.q, blocks: f.blocks }, t.label) })),
    })).filter(t => t.faqs.length);
  }, [data]);

  const terms = useMemo(() => searchTerms(query), [query]);
  const searching = terms.length > 0;
  const shown = useMemo(() => topics
    .map(t => ({ ...t, faqs: t.faqs.filter(f => matches(f.text, terms)) }))
    .filter(t => t.faqs.length), [topics, terms]);
  const total = topics.reduce((n, t) => n + t.faqs.length, 0);
  const found = shown.reduce((n, t) => n + t.faqs.length, 0);

  const flip = id => prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  };
  const toggle = id => (searching ? setShut(flip(id)) : setOpened(flip(id)));

  if (error) return <div className="card text-sm text-red-600">{error}</div>;
  if (!data) return <div className="card text-sm text-gray-400">Loading…</div>;

  return (
    <div className="space-y-4">
      <SearchBar query={query} setQuery={search} found={found} total={total} />

      {data.admin && (
        <p className="text-xs text-gray-500">
          You are seeing the questions for admins as well, marked Admins only. Members do not see those.
        </p>
      )}

      {!searching && topics.length > 1 && (
        <nav aria-label="FAQ topics" className="flex flex-wrap gap-2">
          {topics.map(t => (
            <a key={t.id ?? 'all'} href={`#${topicAnchor(t.id)}`}
              onClick={e => { e.preventDefault(); jumpTo(topicAnchor(t.id)); }}
              className="px-3 py-1.5 text-xs rounded-full border border-gray-200 bg-white text-church-navy hover:border-church-gold">
              {t.label}
            </a>
          ))}
        </nav>
      )}

      {shown.map(t => (
        <section key={t.id ?? 'all'} id={topicAnchor(t.id)} aria-labelledby={`${topicAnchor(t.id)}-title`} className="card scroll-mt-4">
          <h2 id={`${topicAnchor(t.id)}-title`} className="section-heading mb-1">
            <Marked text={t.label} terms={terms} />
          </h2>
          {t.faqs.map(f => (
            <Question key={f.id} faq={f} terms={terms}
              open={searching ? !shut.has(f.id) : opened.has(f.id)}
              onToggle={() => toggle(f.id)} />
          ))}
        </section>
      ))}

      {searching && found > 0 && (
        <div className="text-center">
          <button type="button" onClick={() => search('')} className="text-sm text-church-navy hover:underline">
            Show every question again
          </button>
        </div>
      )}
    </div>
  );
}
