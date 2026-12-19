import { useState, useEffect, useCallback } from 'react';
import {
  loadPush, savePushPrefs, removePushDevice, sendTestPush,
  deviceSupport, currentEndpoint, turnOnHere, turnOffHere,
} from '../lib/push';

// ─── Phone notifications ──────────────────────────────────────────────────────
//
// Settings → Notifications. Off until the member turns it on for a device;
// each phone, tablet or computer is turned on and off by itself. Once one is
// on, the member chooses which groups of bell notifications reach it and the
// quiet hours they wait through. The bell itself is unchanged: a push is only
// a copy of what lands there.

const hourLabel = h => {
  const suffix = h < 12 ? 'AM' : 'PM';
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve} ${suffix}`;
};
const HOURS = Array.from({ length: 24 }, (_, h) => h);

function addedOn(sqlTime) {
  if (!sqlTime) return '';
  const d = new Date(`${sqlTime.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function SupportNote({ support }) {
  if (support === 'add-icon') {
    return (
      <p className="text-xs text-gray-600 mt-2">
        On an iPhone or iPad, phone notifications work from the portal&apos;s icon on your Home Screen.
        In Safari, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>. Open the portal from
        that icon and come back here to turn them on.
      </p>
    );
  }
  if (support === 'blocked') {
    return (
      <p className="text-xs text-gray-600 mt-2">
        Notifications are blocked for the portal on this device. Allow them in the device&apos;s settings
        for this site, then come back here.
      </p>
    );
  }
  if (support === 'unsupported') {
    return (
      <p className="text-xs text-gray-600 mt-2">
        This browser can&apos;t show notifications. Chrome on Android works, and so does the portal&apos;s
        Home Screen icon on an iPhone or iPad.
      </p>
    );
  }
  return null;
}

export default function PhoneNotifications() {
  const [data,    setData]    = useState(null);
  const [here,    setHere]    = useState(null);   // this device's push address, if on
  const [busy,    setBusy]    = useState('');
  const [error,   setError]   = useState('');
  const [note,    setNote]    = useState('');
  const support = deviceSupport();

  const load = useCallback(async () => {
    try {
      const [json, endpoint] = await Promise.all([loadPush(), currentEndpoint()]);
      setData(json);
      setHere(endpoint);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function run(key, job, done = '') {
    setBusy(key); setError(''); setNote('');
    try {
      const json = await job();
      if (Array.isArray(json?.devices)) setData(json);
      if (done) setNote(done);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  if (!data) {
    return (
      <div className="card" role="region" aria-label="Phone notifications">
        <h3 className="font-semibold text-church-navy text-sm">Phone notifications</h3>
        {error
          ? <p className="text-sm text-red-600 mt-2">{error}</p>
          : <p className="text-xs text-gray-400 mt-2">Loading…</p>}
      </div>
    );
  }

  const devices = data.devices || [];
  const onHere  = !!here && devices.some(d => d.endpoint === here);

  return (
    <div className="card" role="region" aria-label="Phone notifications">
      <h3 className="font-semibold text-church-navy text-sm">Phone notifications</h3>
      <p className="text-xs text-gray-500 mt-0.5">
        A note on your phone when something in your bell needs you. Only a one-line title shows on the
        lock screen; the details open in the portal.
      </p>

      {!data.enabled ? (
        <p className="text-xs text-gray-600 mt-2">Phone notifications aren&apos;t switched on for the portal yet.</p>
      ) : (
        <>
          <SupportNote support={support} />

          {support === 'ready' && !onHere && (
            <button
              type="button"
              className="btn-primary mt-3"
              disabled={!!busy}
              onClick={() => run('on', async () => {
                const json = await turnOnHere(data.publicKey);
                setHere(await currentEndpoint());
                return json;
              }, 'Phone notifications are on for this device.')}
            >
              {busy === 'on' ? 'Turning on…' : 'Turn on for this phone'}
            </button>
          )}

          {devices.length > 0 && (
            <ul className="mt-3 divide-y divide-gray-100 border border-gray-100 rounded-lg" aria-label="Devices">
              {devices.map(d => (
                <li key={d.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="text-sm text-church-navy">{d.label || 'Device'}</span>
                    {d.endpoint === here && <span className="ml-2 text-xs text-church-gold font-medium">This device</span>}
                    {addedOn(d.addedAt) && <span className="block text-xs text-gray-400">Turned on {addedOn(d.addedAt)}</span>}
                  </span>
                  <button
                    type="button"
                    className="text-xs text-red-600 hover:underline"
                    disabled={!!busy}
                    onClick={() => run(`off-${d.id}`, async () => {
                      if (d.endpoint === here) {
                        const json = await turnOffHere();
                        setHere(null);
                        return json;
                      }
                      return removePushDevice(d.id);
                    })}
                  >
                    Turn off
                  </button>
                </li>
              ))}
            </ul>
          )}

          {devices.length > 0 && (
            <>
              <fieldset className="mt-4">
                <legend className="text-xs font-semibold text-church-navy">What reaches your phone</legend>
                {data.groups.map(g => (
                  <label key={g.id} className="flex items-start gap-3 mt-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!data.prefs.groups[g.id]}
                      disabled={!!busy}
                      onChange={e => run(`group-${g.id}`, () => savePushPrefs({ groups: { [g.id]: e.target.checked } }))}
                      className="mt-0.5 w-4 h-4 rounded border-gray-300 text-church-gold focus:ring-church-gold"
                    />
                    <span className="min-w-0">
                      <span className="text-sm text-church-navy block">{g.label}</span>
                      <span className="text-xs text-gray-500 block mt-0.5">{g.help}</span>
                    </span>
                  </label>
                ))}
              </fieldset>

              <fieldset className="mt-4">
                <legend className="text-xs font-semibold text-church-navy">Quiet hours</legend>
                <label className="flex items-start gap-3 mt-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={data.prefs.quiet.on}
                    disabled={!!busy}
                    onChange={e => run('quiet', () => savePushPrefs({ quiet: { on: e.target.checked } }))}
                    className="mt-0.5 w-4 h-4 rounded border-gray-300 text-church-gold focus:ring-church-gold"
                  />
                  <span className="text-sm text-church-navy">Hold notifications overnight until morning</span>
                </label>
                {data.prefs.quiet.on && (
                  <div className="flex flex-wrap items-center gap-2 mt-2 text-sm text-gray-700">
                    <span>From</span>
                    <select
                      aria-label="Quiet hours start"
                      className="border border-gray-300 rounded-lg px-2 py-1 text-sm bg-white"
                      value={data.prefs.quiet.from}
                      disabled={!!busy}
                      onChange={e => run('quiet', () => savePushPrefs({ quiet: { from: Number(e.target.value) } }))}
                    >
                      {HOURS.map(h => <option key={h} value={h}>{hourLabel(h)}</option>)}
                    </select>
                    <span>to</span>
                    <select
                      aria-label="Quiet hours end"
                      className="border border-gray-300 rounded-lg px-2 py-1 text-sm bg-white"
                      value={data.prefs.quiet.to}
                      disabled={!!busy}
                      onChange={e => run('quiet', () => savePushPrefs({ quiet: { to: Number(e.target.value) } }))}
                    >
                      {HOURS.map(h => <option key={h} value={h}>{hourLabel(h)}</option>)}
                    </select>
                    <span className="text-xs text-gray-400">church time</span>
                  </div>
                )}
              </fieldset>

              <button
                type="button"
                className="mt-4 px-4 py-2 rounded-lg border border-church-navy text-church-navy text-sm hover:bg-church-cream transition-colors"
                disabled={!!busy}
                onClick={() => run('test', sendTestPush, 'Test sent. It should arrive in a few seconds.')}
              >
                {busy === 'test' ? 'Sending…' : 'Send a test notification'}
              </button>
            </>
          )}
        </>
      )}

      {note  && <p className="text-sm text-green-700 mt-2" role="status">{note}</p>}
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
    </div>
  );
}
