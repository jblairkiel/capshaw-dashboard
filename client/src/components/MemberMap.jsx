import { useState, useEffect, useCallback, useRef } from 'react';

// The directory's Member Map tab: each household with a street address as a
// pin on a Google map (GET /api/member-map). The map itself is a small page of
// its own (/api/member-map/frame), shown in a frame, so Google's script runs
// under its own rules and the rest of the portal keeps its stricter ones.
//
// The server looks addresses up a few at a time, so the first visit after an
// import asks again until every one has been tried. Without a Google key the
// tab still lists every household with a link that opens it in Google Maps.

const API = '/api/member-map';
// Each call looks up 25 addresses, so this covers a directory of a few
// hundred households before it stops asking.
const MAX_ROUNDS = 20;

const mapsSearchUrl = address => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

function HouseholdList({ households }) {
  return (
    <ul className="divide-y divide-gray-100 border border-gray-200 rounded-lg bg-white">
      {households.map(h => (
        <li key={h.key} className="px-3 py-2 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <p className="text-sm font-medium text-church-navy">{h.familyName} Family</p>
            <p className="text-xs text-gray-500">{h.members.join(', ')}</p>
            <p className="text-xs text-gray-500">{h.address}</p>
          </div>
          <a
            href={mapsSearchUrl(h.address)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-church-navy hover:underline"
          >
            Open in Google Maps
          </a>
        </li>
      ))}
    </ul>
  );
}

function OwnHousehold({ mine, onChange, saving }) {
  if (!mine) return null;
  return (
    <label className="flex items-center gap-2 text-sm text-gray-600">
      <input
        type="checkbox"
        checked={!mine.hidden}
        disabled={saving}
        onChange={e => onChange(!e.target.checked)}
      />
      Show our home on the Member Map
    </label>
  );
}

export default function MemberMap() {
  const [data,    setData]    = useState(null);
  const [error,   setError]   = useState('');
  const [saving,  setSaving]  = useState(false);
  // Bumped when the pins change, so the frame loads the new set.
  const [frameVersion, setFrameVersion] = useState(0);
  const alive = useRef(true);

  const load = useCallback(async () => {
    setError('');
    try {
      let json;
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const res = await fetch(API, { credentials: 'include' });
        json = await res.json();
        if (!json.success) throw new Error(json.error || 'The map could not be loaded');
        if (!alive.current) return;
        setData(json);
        if (!json.pending || json.problem) break;
      }
      setFrameVersion(v => v + 1);
    } catch (err) {
      if (alive.current) setError(err.message);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    return () => { alive.current = false; };
  }, [load]);

  async function setHidden(hidden) {
    setSaving(true); setError('');
    try {
      const res = await fetch(`${API}/household/${data.mine.personId}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hidden }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (!data) {
    return error
      ? <p className="text-sm text-red-600">{error}</p>
      : (
        <div className="flex items-center justify-center py-16">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-church-gold" aria-label="Loading the map" />
        </div>
      );
  }

  const { configured, pins, households, notFound, pending, hidden, problem, mine, canKeep } = data;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-gray-400">
          {configured
            ? `${pins.length} of ${households.length} ${households.length === 1 ? 'home' : 'homes'} on the map`
            : `${households.length} ${households.length === 1 ? 'home' : 'homes'} with an address`}
          {pending > 0 && !problem && ` · finding ${pending} more…`}
        </p>
        <OwnHousehold mine={mine} onChange={setHidden} saving={saving} />
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {!configured ? (
        <>
          <p className="text-sm text-gray-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            The map is not set up yet{canKeep ? ': it needs a Google Maps key in the server settings (README, Member Map).' : '.'}{' '}
            Until then, each home below opens in Google Maps.
          </p>
          {households.length > 0 && <HouseholdList households={households} />}
        </>
      ) : (
        <>
          {problem && (
            <p className="text-sm text-amber-700">
              {canKeep ? `Google would not look up the rest of the addresses: ${problem}` : 'Some homes cannot be placed on the map right now.'}
            </p>
          )}
          <iframe
            key={frameVersion}
            title="Member Map"
            src={`${API}/frame?v=${frameVersion}`}
            className="w-full h-[70vh] min-h-[360px] rounded-lg border border-gray-200 bg-gray-50"
          />
          {canKeep && notFound.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs text-gray-500">
                Google could not place {notFound.length === 1 ? 'this address' : 'these addresses'}. Check {notFound.length === 1 ? 'it' : 'them'} in the directory:
              </p>
              <HouseholdList households={notFound} />
            </div>
          )}
        </>
      )}

      {canKeep && hidden > 0 && (
        <p className="text-xs text-gray-400">
          {hidden} {hidden === 1 ? 'household has' : 'households have'} asked to be left off the map.
        </p>
      )}
    </div>
  );
}
