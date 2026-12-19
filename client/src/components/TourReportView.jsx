import { useState, useEffect, useCallback, useMemo } from 'react';
import { stepTitle } from '../lib/tour';

// Admin → Welcome Tour: how members are getting on with the tour new accounts
// are offered (server/lib/memberTour.js keeps the record and works out every
// figure here). Only members' own use of the portal is counted — never an
// admin viewing as somebody — and none of it leaves the portal.

const API = '/api/tour';

async function call(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    ...options,
  });
  const json = await res.json().catch(() => ({}));
  if (!json.success) throw new Error(json.error || 'Something went wrong');
  return json;
}

const STATUS = {
  'not-yet-in':     { label: 'Not signed in since',   tone: 'bg-gray-100 text-gray-600' },
  'not-needed':     { label: 'Joined before the tour', tone: 'bg-gray-100 text-gray-600' },
  due:              { label: 'Not offered yet',      tone: 'bg-gray-100 text-gray-600' },
  postponed:        { label: 'Said not now',         tone: 'bg-amber-100 text-amber-800' },
  started:          { label: 'Started',              tone: 'bg-sky-100 text-sky-800' },
  'taking-it-now':  { label: 'Taking it now',        tone: 'bg-sky-100 text-sky-800' },
  'left-partway':   { label: 'Left partway',         tone: 'bg-amber-100 text-amber-800' },
  ended:            { label: 'Ended it early',       tone: 'bg-amber-100 text-amber-800' },
  completed:        { label: 'Finished',             tone: 'bg-emerald-100 text-emerald-800' },
  declined:         { label: 'Said no thanks',       tone: 'bg-red-100 text-red-700' },
};
const statusOf = s => STATUS[s] || { label: s, tone: 'bg-gray-100 text-gray-600' };

const SOURCES = { 'first-sign-in': 'when first offered', 'how-it-works': "from FAQ's/How it works", menu: 'from the menu under their name' };

function duration(seconds) {
  if (seconds == null) return '—';
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  if (m < 60) return rest ? `${m}m ${rest}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function hours(h) {
  if (h == null) return '—';
  if (h < 1) return 'under an hour';
  if (h < 48) return `${Math.round(h)} hours`;
  return `${Math.round(h / 24)} days`;
}

const percent = n => (n == null ? '—' : `${n}%`);
const day = iso => (iso ? new Date(iso.replace(' ', 'T') + (iso.endsWith('Z') ? '' : 'Z')).toLocaleDateString() : '—');

function Tile({ label, value, note }) {
  return (
    <div className="card !p-4">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="text-2xl font-semibold text-church-navy mt-1">{value}</p>
      {note && <p className="text-xs text-gray-400 mt-1">{note}</p>}
    </div>
  );
}

export default function TourReportView() {
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    call(`${API}/report`).then(j => setReport(j.report)).catch(e => setError(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  const offerAgain = async person => {
    setBusy(person.id);
    setNotice('');
    try {
      await call(`${API}/report/${person.id}/again`, { method: 'POST', body: '{}' });
      setNotice(`${person.name} will be offered the tour the next time they open the portal.`);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const people = useMemo(() => {
    if (!report) return [];
    return filter === 'all' ? report.members : report.members.filter(p => p.status === filter);
  }, [report, filter]);

  if (error && !report) return <div className="card text-sm text-red-600">{error}</div>;
  if (!report) return <div className="card text-sm text-gray-400">Loading…</div>;

  const s = report.summary;
  const items = Object.fromEntries(report.profileItems.map(i => [i.id, i.label]));
  const devices = Object.entries(s.devices).sort((a, b) => b[1] - a[1]);
  const statuses = Object.entries(s.statusCounts).sort((a, b) => b[1] - a[1]);
  const again = Object.entries(s.againBySource);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-church-navy">Welcome Tour</h1>
        <p className="text-sm text-gray-500 mt-1">
          The tour members are offered the first time they open the portal after their account is approved.
          Time counts only while the tour is on screen. A tour left for {report.idleMinutes} minutes counts as left partway.
          Admins viewing as a member are never counted.
        </p>
      </div>

      {error && <div className="card text-sm text-red-600">{error}</div>}
      {notice && <div className="card text-sm text-emerald-700">{notice}</div>}

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="Offered the tour" value={s.offered} note={`of ${s.members} members`} />
        <Tile label="Started it" value={s.started} note={`${percent(s.startRate)} of those offered`} />
        <Tile label="Finished it" value={s.completed} note={`${percent(s.completionRate)} of those who started`} />
        <Tile label="Ended it early" value={s.endedEarly} />
        <Tile label="Time on the tour" value={duration(s.medianActiveSeconds)} note={`typical, for those who finished (average ${duration(s.averageActiveSeconds)})`} />
        <Tile label="Start to finish" value={duration(s.medianElapsedSeconds)} note="typical, including breaks" />
        <Tile label="From approval to starting" value={hours(s.medianHoursFromApproval)} note="typical" />
        <Tile label="Took it again" value={s.takenAgain} note={`${s.membersTakingAgain} member${s.membersTakingAgain === 1 ? '' : 's'}`} />
      </section>

      <section className="card">
        <h2 className="section-heading">Where members are</h2>
        {statuses.length === 0 ? <p className="text-sm text-gray-500">Nobody yet.</p> : (
          <div className="flex flex-wrap gap-2">
            {statuses.map(([k, n]) => (
              <span key={k} className={`text-xs px-2.5 py-1 rounded-full font-medium ${statusOf(k).tone}`}>
                {statusOf(k).label}: {n}
              </span>
            ))}
          </div>
        )}
        <p className="text-xs text-gray-500 mt-3">
          Back presses per tour: {s.averageBackPresses ?? '—'} on average. Picked up again after stopping: {s.resumes}.
        </p>
      </section>

      <section className="card overflow-x-auto">
        <h2 className="section-heading">Step by step</h2>
        <p className="text-xs text-gray-500 mb-3">First tours only. Stopped here counts the tours that ended, or were left, on that step.</p>
        {report.funnel.length === 0 ? <p className="text-sm text-gray-500">Nobody has started the tour yet.</p> : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 border-b border-gray-100">
                <th className="py-2 pr-3">Step</th>
                <th className="py-2 pr-3">Reached</th>
                <th className="py-2 pr-3">Typical time</th>
                <th className="py-2 pr-3">Average time</th>
                <th className="py-2 pr-3">Stopped here</th>
              </tr>
            </thead>
            <tbody>
              {report.funnel.map(f => (
                <tr key={f.step} className="border-b border-gray-50">
                  <td className="py-2 pr-3 text-church-navy">{stepTitle(f.step)}</td>
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-2">
                      <div className="w-20 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                        <div className="h-full bg-church-gold" style={{ width: `${f.reachedPct ?? 0}%` }} />
                      </div>
                      <span>{f.reached} ({percent(f.reachedPct)})</span>
                    </div>
                  </td>
                  <td className="py-2 pr-3">{duration(f.medianSeconds)}</td>
                  <td className="py-2 pr-3">{duration(f.averageSeconds)}</td>
                  <td className="py-2 pr-3">{f.stoppedHere || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="grid md:grid-cols-2 gap-4">
        <div className="card">
          <h2 className="section-heading">Profiles</h2>
          {s.profile.runs === 0 ? (
            <p className="text-sm text-gray-500">No finished tours by members linked to the directory yet.</p>
          ) : (
            <>
              <p className="text-sm text-gray-700">
                Profiles had {s.profile.averageBefore} of {report.profileItems.length} details filled in when the tour began,
                and {s.profile.averageAfter} when it ended. {s.profile.addedSomething} of {s.profile.runs} added something during the tour,
                and {s.profile.improvedSinceTour} have added more since.
              </p>
              <ul className="text-sm text-gray-600 mt-3 space-y-1">
                {Object.entries(s.profile.addedByItem).map(([id, n]) => (
                  <li key={id}>{items[id] || id}: added by {n}</li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="card">
          <h2 className="section-heading">Devices and taking it again</h2>
          {devices.length === 0 ? <p className="text-sm text-gray-500">No tours yet.</p> : (
            <ul className="text-sm text-gray-700 space-y-1">
              {devices.map(([d, n]) => <li key={d}>{d === 'unknown' ? 'Not known' : d[0].toUpperCase() + d.slice(1)}: {n}</li>)}
            </ul>
          )}
          {again.length > 0 && (
            <ul className="text-sm text-gray-600 mt-3 space-y-1">
              {again.map(([src, n]) => <li key={src}>Taken again {SOURCES[src] || src}: {n}</li>)}
            </ul>
          )}
        </div>
      </section>

      <section className="card overflow-x-auto">
        <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
          <h2 className="section-heading mb-0 border-0">Each member</h2>
          <label className="text-sm text-gray-600 flex items-center gap-2">
            Show
            <select value={filter} onChange={e => setFilter(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1 text-sm">
              <option value="all">Everyone</option>
              {statuses.map(([k]) => <option key={k} value={k}>{statusOf(k).label}</option>)}
            </select>
          </label>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-gray-500 border-b border-gray-100">
              <th className="py-2 pr-3">Member</th>
              <th className="py-2 pr-3">Tour</th>
              <th className="py-2 pr-3">Started</th>
              <th className="py-2 pr-3">Time</th>
              <th className="py-2 pr-3">Steps</th>
              <th className="py-2 pr-3">Device</th>
              <th className="py-2 pr-3">Profile</th>
              <th className="py-2 pr-3">Again</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {people.map(p => (
              <tr key={p.id} className="border-b border-gray-50 align-top">
                <td className="py-2 pr-3 text-church-navy">{p.name}</td>
                <td className="py-2 pr-3">
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${statusOf(p.status).tone}`}>
                    {statusOf(p.status).label}
                  </span>
                  {p.postpones > 0 && <span className="block text-xs text-gray-400 mt-1">Not now ×{p.postpones}</span>}
                </td>
                <td className="py-2 pr-3 whitespace-nowrap">{p.first ? day(p.first.startedAt) : '—'}</td>
                <td className="py-2 pr-3 whitespace-nowrap">{p.first ? duration(p.first.activeSeconds) : '—'}</td>
                <td className="py-2 pr-3 whitespace-nowrap">
                  {p.first ? `${p.first.stepsSeen} of ${p.first.stepsTotal}` : '—'}
                  {p.first && p.first.outcome !== 'completed' && p.first.lastStep && (
                    <span className="block text-xs text-gray-400">last: {stepTitle(p.first.lastStep)}</span>
                  )}
                </td>
                <td className="py-2 pr-3">{p.first?.device ? p.first.device : '—'}</td>
                <td className="py-2 pr-3 whitespace-nowrap">
                  {p.profile.before != null
                    ? `${p.profile.before} → ${p.profile.afterTour ?? '…'} of ${p.profile.total}`
                    : p.profile.now != null ? `${p.profile.now} of ${p.profile.total}` : '—'}
                </td>
                <td className="py-2 pr-3">{p.timesAgain || ''}</td>
                <td className="py-2 text-right">
                  <button
                    onClick={() => offerAgain(p)}
                    disabled={busy === p.id}
                    className="text-xs px-2.5 py-1 rounded-lg border border-church-navy text-church-navy hover:bg-church-cream disabled:opacity-50 whitespace-nowrap"
                  >
                    Offer again
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {people.length === 0 && <p className="text-sm text-gray-500 py-3">Nobody here.</p>}
      </section>
    </div>
  );
}
