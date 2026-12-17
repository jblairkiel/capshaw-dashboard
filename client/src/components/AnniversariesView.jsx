import { useState } from 'react';
import { dateWithYear, milestone, isAnniversary } from '../lib/anniversaries';

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

// The next time this month and day comes round: how many days off, and in
// which year (so a birthday can say how old somebody turns).
// Counted from the start of today, so the day itself is 0 ("Today!").
function nextOccurrence(monthNum, day) {
  const now   = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let next = new Date(today.getFullYear(), monthNum - 1, day);
  if (next < today) next = new Date(today.getFullYear() + 1, monthNum - 1, day);
  return { days: Math.round((next - today) / 86400000), year: next.getFullYear() };
}

// Whoever looks after the directory may set or correct the year, and hide it
// from members (admins and directory keepers still see it). The site gives
// only the month and day, so the portal keeps both through each refresh
// (server/routes/scraper.js).
function YearEditor({ row, onSaved }) {
  const [open, setOpen]   = useState(false);
  const [value, setValue] = useState(row.year ? String(row.year) : '');
  const [hide, setHide]   = useState(!!row.hideYear);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(e) {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      const res  = await fetch(`/api/records/anniversaries/${row.id}`, {
        method: 'PATCH', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: value.trim(), hide_year: hide }),
      });
      const json = await res.json().catch(() => ({}));
      if (!json.success) throw new Error(json.error || 'Could not save the year');
      onSaved({ year: json.row.year ?? null, hideYear: json.row.hide_year === 1 });
      setOpen(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => { setValue(row.year ? String(row.year) : ''); setHide(!!row.hideYear); setOpen(true); }}
        className="text-xs text-church-navy hover:underline whitespace-nowrap"
        aria-label={`${row.year ? 'Change' : 'Add'} the year for ${row.names}`}>
        {row.year ? 'Change year' : 'Add year'}
      </button>
    );
  }
  return (
    <form onSubmit={save} className="flex flex-wrap items-center justify-end gap-1.5">
      <input type="text" inputMode="numeric" maxLength={4} value={value} onChange={e => setValue(e.target.value)}
        aria-label={`Year for ${row.names}`} placeholder="Year" autoFocus
        className="w-16 border border-gray-300 rounded px-2 py-0.5 text-xs" />
      <label className="inline-flex items-center gap-1 text-xs text-gray-600">
        <input type="checkbox" checked={hide} onChange={e => setHide(e.target.checked)} />
        Hide from members
      </label>
      <button type="submit" disabled={saving} className="text-xs font-medium text-church-navy hover:underline">Save</button>
      <button type="button" onClick={() => setOpen(false)} className="text-xs text-gray-400 hover:underline">Cancel</button>
      {error && <span className="w-full text-right text-xs text-red-600">{error}</span>}
    </form>
  );
}

export default function AnniversariesView({ data, canEdit = false }) {
  const [monthFilter, setMonthFilter] = useState('All');
  const [search, setSearch] = useState('');
  // Years saved on this page ({ year, hideYear }, by row id), until the next
  // load brings them back from the server.
  const [savedYears, setSavedYears] = useState({});

  if (!data) {
    return (
      <div className="card flex items-center justify-center h-48 text-gray-400">
        No data — click Update Site to load.
      </div>
    );
  }

  const now       = new Date();
  const thisMonth = MONTHS[now.getMonth()];
  const nextMonth = MONTHS[(now.getMonth() + 1) % 12];

  const withDays = data.map(a => {
    const saved = a.id !== undefined ? savedYears[a.id] : undefined;
    const year = saved ? saved.year : (a.year ?? null);
    const hideYear = saved ? saved.hideYear : !!a.hideYear;
    const next = nextOccurrence(a.monthNum, a.day);
    return { ...a, year, hideYear, daysUntil: next.days, nextYear: next.year };
  });

  const upcoming = withDays
    .filter(a => a.daysUntil <= 30)
    .sort((a, b) => a.daysUntil - b.daysUntil);

  const thisMonthCount = data.filter(a => a.month === thisMonth).length;
  const nextMonthCount = data.filter(a => a.month === nextMonth).length;
  const sevenDayCount  = upcoming.filter(a => a.daysUntil <= 7).length;

  const filtered = withDays.filter(a => {
    const matchMonth  = monthFilter === 'All' || a.month === monthFilter;
    const matchSearch = !search || a.names.toLowerCase().includes(search.toLowerCase());
    return matchMonth && matchSearch;
  });

  const grouped = MONTHS.reduce((acc, m) => {
    const rows = filtered.filter(a => a.month === m);
    if (rows.length) acc[m] = rows;
    return acc;
  }, {});

  return (
    <div className="space-y-5">
      <h2 className="section-heading">Birthdays &amp; Anniversaries</h2>

      {/* Metrics */}
      <div className="grid grid-cols-3 gap-4">
        <div className="card text-center py-4">
          <p className="text-2xl font-bold text-church-navy">{sevenDayCount}</p>
          <p className="text-xs text-gray-500 mt-1">Within 7 days</p>
        </div>
        <div className="card text-center py-4">
          <p className="text-2xl font-bold text-church-gold">{thisMonthCount}</p>
          <p className="text-xs text-gray-500 mt-1">This month ({thisMonth})</p>
        </div>
        <div className="card text-center py-4">
          <p className="text-2xl font-bold text-gray-400">{nextMonthCount}</p>
          <p className="text-xs text-gray-500 mt-1">Next month ({nextMonth})</p>
        </div>
      </div>

      {/* Upcoming 30 days */}
      {upcoming.length > 0 && (
        <div className="card p-0 overflow-hidden">
          <div className="bg-church-navy px-4 py-2">
            <h3 className="text-church-gold text-sm font-semibold">Coming Up — Next 30 Days</h3>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-left text-xs text-gray-500 uppercase tracking-wide">
                <th className="px-4 py-2">Date</th>
                <th className="px-4 py-2">Who</th>
                <th className="px-4 py-2 text-right">Days Away</th>
              </tr>
            </thead>
            <tbody>
              {upcoming.map((a, i) => (
                <tr key={a.id ?? a.key ?? i} className={`${i % 2 === 0 ? 'bg-white' : 'bg-gray-50'} ${a.daysUntil <= 7 ? 'font-medium' : ''}`}>
                  <td className="px-4 py-2 text-gray-500 whitespace-nowrap">{dateWithYear(a)}</td>
                  <td className="px-4 py-2 text-church-navy">
                    {a.names}
                    {milestone(a, a.nextYear) && <span className="ml-2 text-xs text-gray-500">{milestone(a, a.nextYear)}</span>}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                      a.daysUntil <= 7  ? 'bg-red-100 text-red-700' :
                      a.daysUntil <= 14 ? 'bg-yellow-100 text-yellow-700' :
                                          'bg-gray-100 text-gray-600'
                    }`}>
                      {a.daysUntil === 0 ? 'Today!' : `${a.daysUntil}d`}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-center">
        <input
          type="text"
          placeholder="Search names…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-church-navy w-48"
        />
        <div className="flex flex-wrap gap-1">
          {['All', ...MONTHS].map(m => (
            <button
              key={m}
              onClick={() => setMonthFilter(m)}
              className={`px-2 py-1 rounded text-xs font-medium transition-colors ${
                monthFilter === m ? 'bg-church-navy text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {m === 'All' ? 'All' : m.slice(0, 3)}
            </button>
          ))}
        </div>
      </div>

      {/* Full year table, grouped by month */}
      <div className="space-y-3">
        {Object.entries(grouped).map(([month, rows]) => (
          <div key={month} className="card p-0 overflow-hidden">
            <div className={`px-4 py-2 ${month === thisMonth ? 'bg-church-gold' : 'bg-gray-100'}`}>
              <h3 className={`text-sm font-semibold ${month === thisMonth ? 'text-church-navy' : 'text-gray-600'}`}>
                {month}
                {month === thisMonth && <span className="ml-2 text-xs font-normal opacity-75">← this month</span>}
              </h3>
            </div>
            <table className="w-full text-sm">
              <tbody>
                {rows.map((a, i) => (
                  <tr key={a.id ?? a.key ?? i} className={i % 2 === 0 ? 'bg-white' : 'bg-gray-50'}>
                    <td className="px-4 py-2 text-gray-500 w-28 whitespace-nowrap">{dateWithYear(a)}</td>
                    <td className="px-4 py-2">
                      {a.names}
                      {milestone(a, a.nextYear) && <span className="ml-2 text-xs text-gray-500">{milestone(a, a.nextYear)}</span>}
                      {a.kind && <span className="ml-2 text-xs text-gray-400">{isAnniversary(a) ? 'anniversary' : 'birthday'}</span>}
                      {a.hideYear && a.year && <span className="ml-2 text-xs text-amber-700">year hidden from members</span>}
                      {canEdit && a.fromProfile && <span className="ml-2 text-xs text-gray-400">from their profile</span>}
                    </td>
                    {canEdit && a.id !== undefined && (
                      <td className="px-4 py-2 text-right">
                        <YearEditor row={a} onSaved={saved => setSavedYears(prev => ({ ...prev, [a.id]: saved }))} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {Object.keys(grouped).length === 0 && (
          <div className="card text-center text-gray-400 py-12">No results match your filter.</div>
        )}
      </div>
    </div>
  );
}
