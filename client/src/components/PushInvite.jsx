import { useState, useEffect } from 'react';
import { loadPush, deviceSupport, isStandalone, currentEndpoint, turnOnHere } from '../lib/push';

// ─── The invitation to phone notifications ────────────────────────────────────
//
// One card at the top of My Week, for people who opened the portal from its
// Home Screen icon and have not turned phone notifications on for this device.
// Not now hides it until the next visit, up to three times, like the welcome
// tour; No thanks, or turning it on, hides it for good on this device.
// Settings → Notifications is where it is changed afterwards.

const KEY = 'capshaw.pushInvite';
const MAX_NOT_NOW = 3;

function readState() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
}
function writeState(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ }
}

export default function PushInvite({ onOpenSettings }) {
  const [show,  setShow]  = useState(false);
  const [key,   setKey]   = useState('');
  const [busy,  setBusy]  = useState(false);
  const [done,  setDone]  = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const state = readState();
    if (state.closed || (state.notNow || 0) >= MAX_NOT_NOW) return undefined;
    if (!isStandalone() || deviceSupport() !== 'ready') return undefined;

    let live = true;
    Promise.all([loadPush(), currentEndpoint()])
      .then(([json, here]) => {
        if (!live || !json.enabled) return;
        if (here && (json.devices || []).some(d => d.endpoint === here)) return;
        setKey(json.publicKey);
        setShow(true);
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  if (!show) return null;

  if (done) {
    return (
      <div className="card bg-church-cream border border-church-gold/40" role="region" aria-label="Phone notifications">
        <p className="text-sm text-church-navy">Phone notifications are on for this device.</p>
        <button type="button" onClick={() => onOpenSettings?.()} className="text-sm underline text-church-navy mt-1">
          Choose what reaches your phone in Settings
        </button>
      </div>
    );
  }

  async function turnOn() {
    setBusy(true); setError('');
    try {
      await turnOnHere(key);
      writeState({ ...readState(), closed: true });
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function notNow() {
    const state = readState();
    writeState({ ...state, notNow: (state.notNow || 0) + 1 });
    setShow(false);
  }

  function noThanks() {
    writeState({ ...readState(), closed: true });
    setShow(false);
  }

  return (
    <div className="card bg-church-cream border border-church-gold/40" role="region" aria-label="Phone notifications">
      <h2 className="font-semibold text-church-navy text-sm">Get your bell on this phone?</h2>
      <p className="text-sm text-gray-700 mt-1">
        A notification when you are put on the schedule, a meeting you are going to changes, or it is
        nearly your turn. Nothing overnight, and you choose what comes in Settings.
      </p>
      <div className="flex flex-wrap items-center gap-3 mt-3">
        <button type="button" className="btn-primary" disabled={busy} onClick={turnOn}>
          {busy ? 'Turning on…' : 'Turn on'}
        </button>
        <button type="button" className="text-sm text-church-navy underline" disabled={busy} onClick={notNow}>Not now</button>
        <button type="button" className="text-sm text-gray-500 underline" disabled={busy} onClick={noThanks}>No thanks</button>
      </div>
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
    </div>
  );
}
