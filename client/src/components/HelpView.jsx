import { useState, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import FaqView from './FaqView';
import HowItWorksView from './HowItWorksView';

// ─── FAQ's/How it works ──────────────────────────────────────────────────────
//
// My Church → FAQ's/How it works: two tabs on one page, the FAQ's first
// (server/lib/faq.js) and How It Works beside it (server/lib/howItWorks.js).
//
// The tab is in the address, so either can be linked to or bookmarked:
// /how-it-works opens the FAQ's, /how-it-works?tab=how-it-works opens How it
// works, and /faq is another name for the page (see PAGE_ALIASES in App.jsx).
// An email's ?page=how-it-works&tab=how-it-works link arrives as initialTab,
// since the app swaps that address for the page's own before this draws.
//
// A tab once opened stays drawn, only hidden, so going back to it keeps its
// search and whatever was open.

export const HELP_TABS = [
  { id: 'faq',          label: "FAQ's" },
  { id: 'how-it-works', label: 'How it works' },
];

const known = id => HELP_TABS.some(t => t.id === id);
const tabId   = id => `help-tab-${id}`;
const panelId = id => `help-panel-${id}`;

export default function HelpView({ onTakeTour, initialTab = null }) {
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const [chosen, setChosen] = useState(() => (known(initialTab) ? initialTab : 'faq'));
  // The address wins, so Back and a bookmark land on the tab they name.
  const tab = known(asked) ? asked : chosen;
  const [seen, setSeen] = useState(() => new Set([tab]));
  const tabs = useRef({});

  const choose = id => {
    setChosen(id);
    setSeen(prev => (prev.has(id) ? prev : new Set([...prev, id])));
    setParams(prev => {
      const next = new URLSearchParams(prev);
      if (id === 'faq') next.delete('tab'); else next.set('tab', id);
      return next;
    }, { replace: true });
  };

  // Left and right arrows move between the tabs, as a tab list should.
  const onKeyDown = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const i = HELP_TABS.findIndex(t => t.id === tab);
    const next = HELP_TABS[(i + (e.key === 'ArrowRight' ? 1 : HELP_TABS.length - 1)) % HELP_TABS.length];
    choose(next.id);
    tabs.current[next.id]?.focus();
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-church-navy">FAQ&apos;s/How it works</h1>
          <p className="text-sm text-gray-500 mt-1">
            Answers to the questions members ask most, and how every part of the portal works.
          </p>
        </div>
        {onTakeTour && (
          <button onClick={onTakeTour} data-tour="replay-tour"
            className="shrink-0 px-3 py-1.5 text-sm rounded-lg bg-church-navy text-white hover:bg-church-navy/90">
            Take the tour
          </button>
        )}
      </div>

      <div role="tablist" aria-label="FAQ's/How it works" onKeyDown={onKeyDown}
        className="flex gap-1 border-b border-gray-200">
        {HELP_TABS.map(t => {
          const active = t.id === tab;
          return (
            <button key={t.id} type="button" role="tab" id={tabId(t.id)}
              ref={el => { tabs.current[t.id] = el; }}
              aria-selected={active} aria-controls={panelId(t.id)} tabIndex={active ? 0 : -1}
              onClick={() => choose(t.id)}
              className={`flex-1 sm:flex-none px-4 py-2.5 text-sm font-medium border-b-2 -mb-px min-h-[44px] transition-colors ${
                active ? 'border-church-gold text-church-navy' : 'border-transparent text-gray-500 hover:text-church-navy'
              }`}>
              {t.label}
            </button>
          );
        })}
      </div>

      {HELP_TABS.filter(t => t.id === tab || seen.has(t.id)).map(t => (
        <div key={t.id} role="tabpanel" id={panelId(t.id)} aria-labelledby={tabId(t.id)} hidden={t.id !== tab}>
          {t.id === 'faq' ? <FaqView /> : <HowItWorksView embedded />}
        </div>
      ))}
    </div>
  );
}
