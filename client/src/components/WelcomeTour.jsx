import { useState, useEffect, useRef, useCallback } from 'react';
import Dialog from './Dialog';
import { tourStepsFor, deviceFor, tourPost, tourState } from '../lib/tour';

// ─── The welcome tour ─────────────────────────────────────────────────────────
//
// Offered once a member's account is approved, the first time they open the
// portal (server/lib/memberTour.js decides when). It opens My Household &
// Preferences first, then walks the menus a page at a time, and ends on How It
// Works, where it can be taken again; it can also be taken again from the
// menu under their name.
//
// The tour runs entirely here. The server only keeps the record: when it was
// offered, each step reached, the time spent on it while the page was in view,
// and how it ended. Nothing waits on those calls, and an admin viewing the
// portal as a member is never offered it or counted (the server ignores them
// too).
//
// `request` is { source, at } from the menu or How It Works: a new one starts
// the tour.

const HIGHLIGHT = 'tour-highlight';

function screenWidth() {
  return typeof window !== 'undefined' ? window.innerWidth : null;
}

export default function WelcomeTour({ user, impersonatedBy, groups, goTo, request }) {
  const counted = !!user && user.role !== 'pending' && !impersonatedBy;
  const [prompt, setPrompt] = useState(null);      // null | { kind: 'welcome' } | { kind: 'resume', resume }
  const [run, setRun] = useState(null);            // null | { runId, steps, index }

  // Time on the current step, counted only while the page is in view.
  const shownSince = useRef(null);
  const unsentMs = useRef(0);
  const runRef = useRef(null);
  runRef.current = run;

  // ── Offer it ──
  useEffect(() => {
    if (!counted) return undefined;
    let live = true;
    tourState().then(t => {
      if (!live || !t) return;
      if (t.autoStart === 'welcome') {
        setPrompt({ kind: 'welcome' });
        tourPost('/prompt');
      } else if (t.autoStart === 'resume' && t.resume?.runId) {
        setPrompt({ kind: 'resume', resume: t.resume });
      }
    });
    return () => { live = false; };
  }, [counted]);

  // ── Keeping time ──
  const takeSeconds = useCallback(() => {
    if (shownSince.current != null) {
      const now = Date.now();
      unsentMs.current += now - shownSince.current;
      shownSince.current = now;
    }
    const seconds = Math.floor(unsentMs.current / 1000);
    unsentMs.current -= seconds * 1000;
    return seconds;
  }, []);

  const restartClock = useCallback(() => {
    unsentMs.current = 0;
    shownSince.current = typeof document !== 'undefined' && document.visibilityState === 'hidden' ? null : Date.now();
  }, []);

  const sendStep = useCallback((r, index, extra = {}) => {
    if (!r?.runId || !counted) return;
    const step = r.steps[index];
    if (!step) return;
    tourPost(`/runs/${r.runId}/step`, { step: step.id, index, ...extra });
  }, [counted]);

  // Leaving the page, or putting it in the background, sends the time so far.
  useEffect(() => {
    if (!run) return undefined;
    const flush = () => {
      const r = runRef.current;
      if (!r) return;
      const seconds = takeSeconds();
      if (seconds > 0) sendStep(r, r.index, { seconds });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flush();
        shownSince.current = null;
      } else if (shownSince.current == null) {
        shownSince.current = Date.now();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
    };
  }, [run, takeSeconds, sendStep]);

  // ── Moving through it ──
  const show = useCallback((r, index) => {
    const step = r.steps[index];
    if (step?.page) goTo(step.page);
    setRun({ ...r, index });
    restartClock();
  }, [goTo, restartClock]);

  const begin = useCallback(async source => {
    setPrompt(null);
    const steps = tourStepsFor(groups);
    const width = screenWidth();
    const started = counted
      ? await tourPost('/runs', { source, device: deviceFor(width), width, stepsTotal: steps.length })
      : null;
    const r = { runId: started?.runId ?? null, steps, index: 0 };
    show(r, 0);
    sendStep(r, 0, { arrived: true });
  }, [groups, counted, show, sendStep]);

  const carryOn = useCallback(resume => {
    setPrompt(null);
    const steps = tourStepsFor(groups);
    let index = steps.findIndex(s => s.id === resume.step);
    if (index < 0) index = Math.min(Math.max(0, resume.index ?? 0), steps.length - 1);
    const r = { runId: resume.runId, steps, index };
    if (counted) tourPost(`/runs/${resume.runId}/resume`);
    show(r, index);
    sendStep(r, index, { arrived: true });
  }, [groups, counted, show, sendStep]);

  const move = useCallback(by => {
    const r = runRef.current;
    if (!r) return;
    const next = r.index + by;
    if (next < 0 || next >= r.steps.length) return;
    const seconds = takeSeconds();
    if (seconds > 0) sendStep(r, r.index, { seconds });
    show(r, next);
    sendStep(r, next, { arrived: true, back: by < 0 });
  }, [takeSeconds, sendStep, show]);

  const finish = useCallback(outcome => {
    const r = runRef.current;
    if (!r) return;
    const step = r.steps[r.index];
    if (r.runId && counted) {
      tourPost(`/runs/${r.runId}/finish`, { outcome, step: step?.id, index: r.index, seconds: takeSeconds() });
    }
    setRun(null);
    shownSince.current = null;
    unsentMs.current = 0;
  }, [counted, takeSeconds]);

  // From the menu or How It Works.
  const lastRequest = useRef(request?.at ?? null);
  useEffect(() => {
    if (!request?.at || request.at === lastRequest.current) return;
    lastRequest.current = request.at;
    if (runRef.current) return;
    begin(request.source);
  }, [request, begin]);

  // ── Outlining what the step is about ──
  const target = run ? run.steps[run.index]?.target : null;
  const runIndex = run?.index;
  useEffect(() => {
    if (!target) return undefined;
    let marked = null;
    let tries = 0;
    const find = () => {
      const el = document.querySelector(`[data-tour="${target}"]`);
      if (el) {
        marked = el;
        el.classList.add(HIGHLIGHT);
        if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return true;
      }
      return false;
    };
    // The profile and How It Works load after the page opens.
    const timer = find() ? null : setInterval(() => {
      tries += 1;
      if (find() || tries > 20) clearInterval(timer);
    }, 150);
    return () => {
      if (timer) clearInterval(timer);
      if (marked) marked.classList.remove(HIGHLIGHT);
    };
  }, [target, runIndex]);

  // ── What it looks like ──
  if (prompt?.kind === 'welcome') {
    const notNow = () => { setPrompt(null); tourPost('/postpone'); };
    const noThanks = () => { setPrompt(null); tourPost('/decline'); };
    return (
      <Dialog title="Welcome to the member portal" subtitle="A short tour, a few minutes" onClose={notNow} width="max-w-md">
        <div className="space-y-3 text-sm text-gray-700">
          <p>Your account is ready{user?.name ? `, ${user.name.split(' ')[0]}` : ''}.</p>
          <p>
            The tour starts with your own profile, so you can fill in your details, then shows you around the
            site a page at a time. You can stop it whenever you like.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            <button onClick={() => begin('first-sign-in')}
              className="px-4 py-2 rounded-lg bg-church-navy text-white text-sm font-medium hover:bg-church-navy/90">
              Start the tour
            </button>
            <button onClick={notNow}
              className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 text-sm hover:bg-gray-50">
              Not now
            </button>
            <button onClick={noThanks}
              className="px-4 py-2 rounded-lg text-gray-500 text-sm hover:text-gray-700 underline">
              No thanks
            </button>
          </div>
          <p className="text-xs text-gray-400">
            Not now asks again the next time you sign in, or on another day. Either way, you can take it any time from
            your name at the top right or from How It Works.
          </p>
        </div>
      </Dialog>
    );
  }

  if (prompt?.kind === 'resume') {
    const stop = () => {
      setPrompt(null);
      tourPost(`/runs/${prompt.resume.runId}/finish`, {
        outcome: 'ended-early', step: prompt.resume.step, index: prompt.resume.index, seconds: 0,
      });
    };
    return (
      <Dialog title="Carry on with the tour?" onClose={() => setPrompt(null)} width="max-w-md">
        <div className="space-y-3 text-sm text-gray-700">
          <p>You stopped partway through the welcome tour. You can pick it up where you left off.</p>
          <div className="flex flex-wrap gap-2 pt-2">
            <button onClick={() => carryOn(prompt.resume)}
              className="px-4 py-2 rounded-lg bg-church-navy text-white text-sm font-medium hover:bg-church-navy/90">
              Carry on
            </button>
            <button onClick={stop}
              className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 text-sm hover:bg-gray-50">
              End the tour
            </button>
          </div>
        </div>
      </Dialog>
    );
  }

  if (!run) return null;
  const step = run.steps[run.index];
  const last = run.index === run.steps.length - 1;
  const percent = Math.round(((run.index + 1) / run.steps.length) * 100);

  return (
    <div
      role="dialog"
      aria-label="Welcome tour"
      className="fixed z-40 inset-x-2 bottom-2 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-96 bg-white rounded-xl shadow-2xl border border-church-gold/40"
    >
      <div className="h-1 bg-gray-100 rounded-t-xl overflow-hidden">
        <div className="h-full bg-church-gold transition-all" style={{ width: `${percent}%` }} />
      </div>
      <div className="px-4 py-3 space-y-2 max-h-[45vh] overflow-y-auto">
        <p className="text-xs text-gray-400">Welcome tour · step {run.index + 1} of {run.steps.length}</p>
        <h3 className="font-semibold text-church-navy">{step.title}</h3>
        {step.body.map((p, i) => <p key={i} className="text-sm text-gray-700">{p}</p>)}
      </div>
      <div className="flex items-center gap-2 px-4 py-3 border-t border-gray-100">
        <button onClick={() => finish('ended-early')} className="text-xs text-gray-500 underline hover:text-gray-700 mr-auto">
          End tour
        </button>
        {run.index > 0 && (
          <button onClick={() => move(-1)}
            className="px-3 py-1.5 rounded-lg border border-gray-300 text-gray-700 text-sm hover:bg-gray-50">
            Back
          </button>
        )}
        {last ? (
          <button onClick={() => finish('completed')}
            className="px-4 py-1.5 rounded-lg bg-church-navy text-white text-sm font-medium hover:bg-church-navy/90">
            Finish
          </button>
        ) : (
          <button onClick={() => move(1)}
            className="px-4 py-1.5 rounded-lg bg-church-navy text-white text-sm font-medium hover:bg-church-navy/90">
            Next
          </button>
        )}
      </div>
    </div>
  );
}
