import { useState, useEffect, useCallback, useRef, useMemo } from 'react';

// The directory's Member Map tab: each household with a street address as a
// pin on a Google map (GET /api/member-map). The map itself is a small page of
// its own (/api/member-map/frame), shown in a frame, so Google's script runs
// under its own rules and the rest of the portal keeps its stricter ones.
//
// The server looks addresses up a few at a time, so the first visit after an
// import asks again until every one has been tried. Without a Google key the
// tab still lists every household with a link that opens it in Google Maps.
//
// With a key there are three layouts: the map, a grid of household cards, or
// both side by side (the default; stacked on a phone). The two talk by
// message, only with the frame on this site: picking a card opens that home
// on the map, clicking a pin picks its card, and the search keeps only the
// matching pins. The choice of layout is remembered on this device.
//
// The church's buildings have pins of their own, which the search never hides,
// and a key above the map that opens each one.
//
// On a computer the page takes the window's width (`data-wide-page` lets the
// page around it widen) and the map fills the window's height. On a phone the
// map sits above the cards, the buttons are big enough to tap, and showing a
// card on the map scrolls up to it.

// The same breakpoint as Tailwind's lg, where the map and the cards sit side
// by side.
const SIDE_BY_SIDE = '(min-width: 1024px)';
const sideBySide = () => typeof window.matchMedia === 'function' && window.matchMedia(SIDE_BY_SIDE).matches;

const API = '/api/member-map';
// Each call looks up 25 addresses, so this covers a directory of a few
// hundred households before it stops asking.
const MAX_ROUNDS = 20;

const mapsSearchUrl = address => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
const directionsUrl = address => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;

const LAYOUTS = [['both', 'Map + Grid'], ['map', 'Map'], ['grid', 'Grid']];
const LAYOUT_KEY = 'memberMap.layout';
function rememberedLayout() {
  try {
    const saved = localStorage.getItem(LAYOUT_KEY);
    return LAYOUTS.some(([id]) => id === saved) ? saved : 'both';
  } catch { return 'both'; }
}
function rememberLayout(layout) {
  try { localStorage.setItem(LAYOUT_KEY, layout); } catch { /* storage off */ }
}

const matches = (household, words) => {
  if (!words) return true;
  const text = [household.familyName, ...household.members, household.address].join(' ').toLowerCase();
  return words.split(/\s+/).every(word => text.includes(word));
};

function HouseholdCard({ household, placed, selected, onShow, cardRef }) {
  return (
    <li
      ref={cardRef}
      aria-current={selected ? 'true' : undefined}
      className={`rounded-lg border bg-white px-3 py-2 ${selected ? 'border-church-gold ring-2 ring-church-gold/40' : 'border-gray-200'}`}
    >
      <p className="text-sm font-medium text-church-navy">{household.familyName} Family</p>
      <p className="text-xs text-gray-500">{household.members.join(', ')}</p>
      <p className="text-xs text-gray-500">{household.address}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm sm:text-xs">
        {onShow && placed && (
          <button
            type="button"
            onClick={() => onShow(household.key)}
            className="py-1 font-medium text-church-navy hover:underline sm:py-0"
            aria-label={`Show the ${household.familyName} family on the map`}
          >
            Show on map
          </button>
        )}
        {!placed && <span className="text-gray-400">Not on the map yet</span>}
        <a href={directionsUrl(household.address)} target="_blank" rel="noopener noreferrer" className="py-1 text-church-navy hover:underline sm:py-0">
          Directions
        </a>
      </div>
    </li>
  );
}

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

// The same colours as the church pins on the map.
const BUILDING_COLOURS = { current: '#1e3a5f', other: '#b7791f' };

function ChurchBuildings({ places, onShow }) {
  if (!places.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-600 sm:text-xs" aria-label="Church buildings" role="group">
      {places.map(building => (
        <button
          key={building.key}
          type="button"
          onClick={() => onShow(building.key)}
          className="inline-flex items-center gap-1.5 py-1 hover:underline sm:py-0"
          aria-label={`Show the ${building.name} on the map`}
        >
          <span
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-full border border-white shadow"
            style={{ backgroundColor: building.current ? BUILDING_COLOURS.current : BUILDING_COLOURS.other }}
          />
          <span className="font-medium text-church-navy">{building.name}</span>
          <span className="text-gray-400">{building.note}</span>
        </button>
      ))}
    </div>
  );
}

function OwnHousehold({ mine, onChange, saving }) {
  if (!mine) return null;
  return (
    <label className="flex items-center gap-2 text-sm text-gray-600">
      <input
        type="checkbox"
        checked={!mine.hidden}
        // Only a parent at the address may change this; anyone else sees it.
        disabled={saving || mine.canChange === false}
        onChange={e => onChange(!e.target.checked)}
      />
      Show our home on the Member Map
      {mine.canChange === false && <span className="text-xs text-gray-400">(a parent can change this)</span>}
    </label>
  );
}

export default function MemberMap() {
  const [data,    setData]    = useState(null);
  const [error,   setError]   = useState('');
  const [saving,  setSaving]  = useState(false);
  // Bumped when the pins change, so the frame loads the new set.
  const [frameVersion, setFrameVersion] = useState(0);
  const [layout,   setLayoutState] = useState(rememberedLayout);
  const [search,   setSearch]   = useState('');
  const [selected, setSelected] = useState(null);
  const alive    = useRef(true);
  const frameRef = useRef(null);
  const cards    = useRef({});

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

  // The search box is only shown with the grid, so it only narrows the map then.
  const words = layout === 'map' ? '' : search.trim().toLowerCase();
  const households = useMemo(() => data?.households || [], [data]);
  const shown = useMemo(() => households.filter(h => matches(h, words)), [households, words]);
  const placed = useMemo(() => new Set((data?.pins || []).map(p => p.key)), [data]);
  const filterKeys = words ? shown.map(h => h.key) : null;
  const filterJson = JSON.stringify(filterKeys);

  // Only to the map frame, and only as this site.
  const tellMap = useCallback(message => {
    frameRef.current?.contentWindow?.postMessage(message, window.location.origin);
  }, []);

  // What the map should be showing, sent again whenever the frame (re)loads.
  const wanted = useRef({ filter: null, selected: null });
  wanted.current = { filter: filterKeys, selected };

  useEffect(() => {
    function onMessage(event) {
      const frame = frameRef.current?.contentWindow;
      if (!frame || event.origin !== window.location.origin || event.source !== frame) return;
      const message = event.data || {};
      if (message.type === 'member-map:ready') {
        if (wanted.current.filter) tellMap({ type: 'member-map:filter', keys: wanted.current.filter });
        if (wanted.current.selected) tellMap({ type: 'member-map:focus', key: wanted.current.selected });
      } else if (message.type === 'member-map:selected' && typeof message.key === 'string') {
        setSelected(message.key);
        cards.current[message.key]?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [tellMap]);

  useEffect(() => {
    tellMap({ type: 'member-map:filter', keys: JSON.parse(filterJson) });
  }, [filterJson, tellMap]);

  function showOnMap(key) {
    setSelected(key);
    tellMap({ type: 'member-map:focus', key });
    // Stacked on a phone, the map is above the cards: bring it into view.
    if (!sideBySide()) frameRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }

  function chooseLayout(next) {
    setLayoutState(next);
    rememberLayout(next);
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

  const { configured, pins, notFound, pending, hidden, problem, mine, canKeep } = data;
  const places = data.places || [];
  const withMap  = layout !== 'grid';
  const withGrid = layout !== 'map';

  return (
    <div className="space-y-3" data-wide-page="">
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
            The map is not set up yet{canKeep ? ': it needs a Google Maps key in the server settings (docs/members.md, Member Map).' : '.'}{' '}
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
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Layout" className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5">
              {LAYOUTS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={layout === id}
                  onClick={() => chooseLayout(id)}
                  className={`px-3 py-1.5 text-sm sm:py-1 sm:text-xs rounded-md ${layout === id ? 'bg-church-navy text-white' : 'text-gray-600 hover:bg-gray-50'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {withGrid && (
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search by name or street"
                aria-label="Search the Member Map"
                className="w-full sm:w-auto sm:flex-1 sm:min-w-[12rem] border border-gray-300 rounded-lg px-3 py-2 text-base sm:py-1.5 sm:text-sm"
              />
            )}
          </div>
          {withGrid && words && (
            <p className="text-xs text-gray-400">
              {shown.length === 0 ? 'No homes match that search.' : `Showing ${shown.length} of ${households.length} ${households.length === 1 ? 'home' : 'homes'}`}
            </p>
          )}
          {withMap && <ChurchBuildings places={places} onShow={showOnMap} />}
          <div className={withMap && withGrid ? 'flex flex-col-reverse gap-3 lg:grid lg:grid-cols-5' : ''}>
            {withGrid && (
              <ul
                aria-label="Households"
                className={withMap
                  ? 'lg:col-span-2 space-y-2 lg:h-[calc(100dvh-15rem)] lg:min-h-[560px] lg:overflow-y-auto lg:pr-1'
                  : 'grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5'}
              >
                {shown.map(h => (
                  <HouseholdCard
                    key={h.key}
                    household={h}
                    placed={placed.has(h.key)}
                    selected={selected === h.key}
                    onShow={withMap ? showOnMap : null}
                    cardRef={el => { cards.current[h.key] = el; }}
                  />
                ))}
              </ul>
            )}
            {withMap && (
              <iframe
                ref={frameRef}
                key={frameVersion}
                title="Member Map"
                src={`${API}/frame?v=${frameVersion}`}
                className={`block w-full scroll-mt-4 rounded-lg border border-gray-200 bg-gray-50 h-[60dvh] min-h-[320px] lg:h-[calc(100dvh-15rem)] lg:min-h-[560px] ${withGrid ? 'lg:col-span-3' : ''}`}
              />
            )}
          </div>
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
