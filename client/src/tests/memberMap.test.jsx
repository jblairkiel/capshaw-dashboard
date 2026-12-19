import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import MemberMap from '../components/MemberMap';
import DirectoryView from '../components/DirectoryView';

// The directory's Member Map tab: the list it falls back to without a Google
// key, the framed map once there is one, asking again while addresses are
// still being looked up, the keeper's notes, and a household leaving itself
// off the map.

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const HARRIS = { key: '1 oak st|35749', familyName: 'Harris', members: ['Jo Harris', 'Ray Harris'], address: '1 Oak St, Harvest, AL 35749' };
const LEE    = { key: '5 elm st|35750', familyName: 'Lee', members: ['Ann Lee'], address: '5 Elm St, 35750' };

const data = over => ({
  success: true, configured: true, mapId: '', households: [HARRIS, LEE],
  pins: [{ ...HARRIS, lat: 34.9, lng: -86.6 }, { ...LEE, lat: 34.8, lng: -86.5 }],
  notFound: [], pending: 0, hidden: 0, problem: '', mine: null, canKeep: false, ...over,
});

function mockApi(answers, put) {
  const queue = [...answers];
  const fetchMock = vi.fn((url, opts = {}) => {
    if (opts.method === 'PUT') return respond(typeof put === 'function' ? put(url, opts) : put);
    return respond(queue.length > 1 ? queue.shift() : queue[0]);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('MemberMap', () => {
  test('without a key, each home is listed with a Google Maps link', async () => {
    mockApi([data({ configured: false, pins: [] })]);
    render(<MemberMap />);
    expect(await screen.findByText(/The map is not set up yet\./)).toBeInTheDocument();
    expect(screen.getByText('2 homes with an address')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'Open in Google Maps' });
    expect(links[0]).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=1%20Oak%20St%2C%20Harvest%2C%20AL%2035749');
    expect(screen.queryByTitle('Member Map')).not.toBeInTheDocument();
  });

  test('the keeper is told where the key goes; one home reads as one', async () => {
    mockApi([data({ configured: false, pins: [], households: [], canKeep: true })]);
    render(<MemberMap />);
    expect(await screen.findByText(/needs a Google Maps key/)).toBeInTheDocument();
    expect(screen.getByText('0 homes with an address')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  test('with a key, the map is framed and the count shown', async () => {
    mockApi([data()]);
    render(<MemberMap />);
    const frame = await screen.findByTitle('Member Map');
    await waitFor(() => expect(frame.getAttribute('src')).toBe('/api/member-map/frame?v=1'));
    expect(screen.getByText('2 of 2 homes on the map')).toBeInTheDocument();
  });

  test('asks again while addresses are still being found, then reloads the frame', async () => {
    const fetchMock = mockApi([
      data({ pins: [], pending: 2, households: [HARRIS] }),
      data({ pins: [{ ...HARRIS, lat: 1, lng: 1 }], households: [HARRIS] }),
    ]);
    render(<MemberMap />);
    expect(await screen.findByText('1 of 1 home on the map')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.getByTitle('Member Map').getAttribute('src')).toBe('/api/member-map/frame?v=1'));
  });

  test('stops asking when Google refuses, and only the keeper sees why', async () => {
    const fetchMock = mockApi([data({ pending: 1, problem: 'Bad key' })]);
    const { unmount } = render(<MemberMap />);
    expect(await screen.findByText('Some homes cannot be placed on the map right now.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    unmount();

    mockApi([data({ pending: 1, problem: 'Bad key', canKeep: true })]);
    render(<MemberMap />);
    expect(await screen.findByText('Google would not look up the rest of the addresses: Bad key')).toBeInTheDocument();
  });

  test('says when it is still finding addresses after its last try', async () => {
    mockApi([data({ pending: 3 })]);
    render(<MemberMap />);
    expect(await screen.findByText(/finding 3 more/)).toBeInTheDocument();
  });

  test('the keeper sees addresses Google could not place and how many households asked to be left off', async () => {
    mockApi([data({ canKeep: true, notFound: [LEE], hidden: 2 })]);
    render(<MemberMap />);
    expect(await screen.findByText(/Google could not place this address/)).toBeInTheDocument();
    expect(screen.getByText('2 households have asked to be left off the map.')).toBeInTheDocument();
  });

  test('plural wording for several unplaced addresses and one hidden household', async () => {
    mockApi([data({ canKeep: true, notFound: [HARRIS, LEE], hidden: 1 })]);
    render(<MemberMap />);
    expect(await screen.findByText(/Google could not place these addresses\. Check them/)).toBeInTheDocument();
    expect(screen.getByText('1 household has asked to be left off the map.')).toBeInTheDocument();
  });

  test('a member does not see the keeper notes', async () => {
    mockApi([data({ notFound: [LEE], hidden: 2 })]);
    render(<MemberMap />);
    await screen.findByTitle('Member Map');
    expect(screen.queryByText(/could not place/)).not.toBeInTheDocument();
    expect(screen.queryByText(/asked to be left off/)).not.toBeInTheDocument();
  });

  test('a household leaves itself off the map', async () => {
    const fetchMock = mockApi(
      [data({ mine: { personId: 7, hidden: false } }), data({ mine: { personId: 7, hidden: true } })],
      { success: true, hidden: true },
    );
    render(<MemberMap />);
    const box = await screen.findByRole('checkbox', { name: 'Show our home on the Member Map' });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() => expect(screen.getByRole('checkbox')).not.toBeChecked());
    const put = fetchMock.mock.calls.find(([, o]) => o?.method === 'PUT');
    expect(put[0]).toBe('/api/member-map/household/7');
    expect(JSON.parse(put[1].body)).toEqual({ hidden: true });
  });

  test('a refused change is shown', async () => {
    mockApi([data({ mine: { personId: 7, hidden: true } })], { success: false, error: 'You can only change this for your own household' });
    render(<MemberMap />);
    fireEvent.click(await screen.findByRole('checkbox'));
    expect(await screen.findByText('You can only change this for your own household')).toBeInTheDocument();
  });

  test('a child sees the choice but cannot change it', async () => {
    mockApi([data({ mine: { personId: 7, hidden: false, canChange: false } })]);
    render(<MemberMap />);
    const box = await screen.findByRole('checkbox', { name: /Show our home on the Member Map/ });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(screen.getByText('(a parent can change this)')).toBeInTheDocument();
  });

  test('a failed load says so, with or without a message', async () => {
    mockApi([{ success: false, error: 'Account pending approval' }]);
    const { unmount } = render(<MemberMap />);
    expect(await screen.findByText('Account pending approval')).toBeInTheDocument();
    unmount();

    mockApi([{ success: false }]);
    render(<MemberMap />);
    expect(await screen.findByText('The map could not be loaded')).toBeInTheDocument();
  });

  test('a load that fails after the map is up keeps the map', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn((url, opts = {}) => {
      if (opts.method === 'PUT') return respond({ success: true });
      calls++;
      return calls === 1 ? respond(data({ mine: { personId: 7, hidden: false } })) : Promise.reject(new Error('offline'));
    }));
    render(<MemberMap />);
    fireEvent.click(await screen.findByRole('checkbox'));
    expect(await screen.findByText('offline')).toBeInTheDocument();
    expect(screen.getByTitle('Member Map')).toBeInTheDocument();
  });

  test('an answer that comes after the tab closed is ignored', async () => {
    let release;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(r => { release = r; })));
    const { unmount } = render(<MemberMap />);
    expect(screen.getByLabelText('Loading the map')).toBeInTheDocument();
    unmount();
    release({ json: () => Promise.resolve(data()) });
    await Promise.resolve();
  });

  test('a failure after the tab closed is ignored too', async () => {
    let fail;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((_r, reject) => { fail = reject; })));
    const { unmount } = render(<MemberMap />);
    unmount();
    fail(new Error('gone'));
    await Promise.resolve();
  });
});

describe('MemberMap — map and grid', () => {
  const ORIGIN = window.location.origin;

  async function openMap(over) {
    mockApi([data(over)]);
    render(<MemberMap />);
    const frame = await screen.findByTitle('Member Map');
    await waitFor(() => expect(screen.getByTitle('Member Map').getAttribute('src')).toBe('/api/member-map/frame?v=1'));
    const current = screen.getByTitle('Member Map');
    const post = vi.spyOn(current.contentWindow, 'postMessage');
    expect(frame).toBeTruthy();
    return { frame: current, post };
  }

  function fromFrame(frame, data, { origin = ORIGIN, source = frame.contentWindow } = {}) {
    const event = new MessageEvent('message', { data, origin });
    Object.defineProperty(event, 'source', { value: source });
    act(() => { window.dispatchEvent(event); });
  }

  const cards = () => screen.getByRole('list', { name: 'Households' });

  test('opens with the map and the households side by side', async () => {
    await openMap({ pins: [{ ...HARRIS, lat: 1, lng: 2 }] });
    expect(screen.getByRole('button', { name: 'Map + Grid' })).toHaveAttribute('aria-pressed', 'true');
    expect(cards()).toHaveTextContent('Harris Family');
    expect(screen.getByRole('button', { name: 'Show the Harris family on the map' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show the Lee family on the map' })).not.toBeInTheDocument();
    expect(screen.getByText('Not on the map yet')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Directions' })[0])
      .toHaveAttribute('href', 'https://www.google.com/maps/dir/?api=1&destination=1%20Oak%20St%2C%20Harvest%2C%20AL%2035749');
  });

  test('the grid alone has no map, and the choice is remembered', async () => {
    await openMap();
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
    expect(screen.queryByTitle('Member Map')).not.toBeInTheDocument();
    expect(cards()).toHaveTextContent('Lee Family');
    expect(screen.queryByRole('button', { name: /on the map/ })).not.toBeInTheDocument();
    expect(localStorage.getItem('memberMap.layout')).toBe('grid');
  });

  test('the map alone has no grid or search', async () => {
    localStorage.setItem('memberMap.layout', 'map');
    mockApi([data()]);
    render(<MemberMap />);
    expect(await screen.findByTitle('Member Map')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Map' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('list', { name: 'Households' })).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  test('an unknown saved layout, or no storage at all, opens both', async () => {
    localStorage.setItem('memberMap.layout', 'sideways');
    mockApi([data()]);
    const { unmount } = render(<MemberMap />);
    expect(await screen.findByRole('button', { name: 'Map + Grid' })).toHaveAttribute('aria-pressed', 'true');
    unmount();

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('off'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('off'); });
    mockApi([data()]);
    render(<MemberMap />);
    fireEvent.click(await screen.findByRole('button', { name: 'Grid' }));
    expect(screen.getByRole('button', { name: 'Grid' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('the search narrows the grid and the pins, and clearing it shows them all', async () => {
    const { frame, post } = await openMap();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the Member Map' }), { target: { value: '  ann  ' } });
    expect(cards()).not.toHaveTextContent('Harris Family');
    expect(screen.getByText('Showing 1 of 2 homes')).toBeInTheDocument();
    expect(post).toHaveBeenLastCalledWith({ type: 'member-map:filter', keys: [LEE.key] }, ORIGIN);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'elm 35750' } });
    expect(cards()).toHaveTextContent('Lee Family');

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nobody' } });
    expect(screen.getByText('No homes match that search.')).toBeInTheDocument();
    expect(post).toHaveBeenLastCalledWith({ type: 'member-map:filter', keys: [] }, ORIGIN);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    expect(post).toHaveBeenLastCalledWith({ type: 'member-map:filter', keys: null }, ORIGIN);
    expect(screen.queryByText(/Showing/)).not.toBeInTheDocument();
    expect(frame).toBeInTheDocument();
  });

  test('one home reads as one when searching', async () => {
    await openMap({ households: [HARRIS], pins: [{ ...HARRIS, lat: 1, lng: 2 }] });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ray' } });
    expect(screen.getByText('Showing 1 of 1 home')).toBeInTheDocument();
  });

  test('picking a card opens it on the map', async () => {
    const { post } = await openMap();
    fireEvent.click(screen.getByRole('button', { name: 'Show the Lee family on the map' }));
    expect(post).toHaveBeenLastCalledWith({ type: 'member-map:focus', key: LEE.key }, ORIGIN);
    expect(screen.getByText('Lee Family').closest('li')).toHaveAttribute('aria-current', 'true');
  });

  test('the church buildings are keyed above the map and open on it', async () => {
    const places = [
      { key: 'church:harvest', name: 'Harvest building', note: 'Where we meet now', address: '1 Church Rd', current: true, lat: 1, lng: 1 },
      { key: 'church:sanderson', name: 'New building', note: '15883 Sanderson Road', address: '2 Church Rd', current: false, lat: 2, lng: 2 },
    ];
    const { post } = await openMap({ places });
    const key = screen.getByRole('group', { name: 'Church buildings' });
    expect(key).toHaveTextContent('Harvest building');
    expect(key).toHaveTextContent('15883 Sanderson Road');
    const dots = key.querySelectorAll('span[aria-hidden="true"]');
    expect(dots[0].style.backgroundColor).toBe('rgb(30, 58, 95)');
    expect(dots[1].style.backgroundColor).toBe('rgb(183, 121, 31)');
    fireEvent.click(screen.getByRole('button', { name: 'Show the New building on the map' }));
    expect(post).toHaveBeenLastCalledWith({ type: 'member-map:focus', key: 'church:sanderson' }, ORIGIN);

    fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
    expect(screen.queryByRole('group', { name: 'Church buildings' })).not.toBeInTheDocument();
  });

  test('no key of church buildings until Google has placed one', async () => {
    await openMap({ places: [] });
    expect(screen.queryByRole('group', { name: 'Church buildings' })).not.toBeInTheDocument();
  });

  test('on a phone, showing a card on the map scrolls up to the map; side by side it does not', async () => {
    const { frame } = await openMap();
    frame.scrollIntoView = vi.fn();
    const show = () => fireEvent.click(screen.getByRole('button', { name: 'Show the Lee family on the map' }));
    vi.stubGlobal('matchMedia', undefined);
    show();                                                   // no matchMedia: treated as a phone
    expect(frame.scrollIntoView).toHaveBeenLastCalledWith({ block: 'start', behavior: 'smooth' });
    const matchMedia = vi.fn(() => ({ matches: true }));
    vi.stubGlobal('matchMedia', matchMedia);
    show();
    expect(matchMedia).toHaveBeenCalledWith('(min-width: 1024px)');
    expect(frame.scrollIntoView).toHaveBeenCalledTimes(1);
    matchMedia.mockReturnValue({ matches: false });
    show();
    expect(frame.scrollIntoView).toHaveBeenCalledTimes(2);
  });

  test('the page marks itself wide, so the directory around it can widen', async () => {
    await openMap();
    expect(document.querySelector('[data-wide-page]')).toContainElement(screen.getByTitle('Member Map'));
  });

  test('clicking a pin picks its card and brings it into view', async () => {
    const { frame } = await openMap();
    const scroll = vi.fn();
    screen.getByText('Harris Family').closest('li').scrollIntoView = scroll;
    fromFrame(frame, { type: 'member-map:selected', key: HARRIS.key });
    expect(screen.getByText('Harris Family').closest('li')).toHaveAttribute('aria-current', 'true');
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });
    // A pin with no card still picks it, quietly.
    fromFrame(frame, { type: 'member-map:selected', key: 'somebody else' });
    expect(screen.getByText('Harris Family').closest('li')).not.toHaveAttribute('aria-current');
  });

  test('a map that has just loaded is told the search and the picked home', async () => {
    const { frame, post } = await openMap();
    fromFrame(frame, { type: 'member-map:ready' });
    expect(post).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'harris' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show the Harris family on the map' }));
    post.mockClear();
    fromFrame(frame, { type: 'member-map:ready' });
    expect(post.mock.calls).toEqual([
      [{ type: 'member-map:filter', keys: [HARRIS.key] }, ORIGIN],
      [{ type: 'member-map:focus', key: HARRIS.key }, ORIGIN],
    ]);
  });

  test('messages from another site, another window, or of no known kind are ignored', async () => {
    const { frame, post } = await openMap();
    fromFrame(frame, { type: 'member-map:selected', key: HARRIS.key }, { origin: 'https://elsewhere.example' });
    fromFrame(frame, { type: 'member-map:selected', key: HARRIS.key }, { source: window });
    fromFrame(frame, null);
    fromFrame(frame, { type: 'member-map:selected', key: 7 });
    fromFrame(frame, { type: 'something-else' });
    expect(screen.getByText('Harris Family').closest('li')).not.toHaveAttribute('aria-current');
    expect(post).not.toHaveBeenCalled();
  });

  test('with no map on screen, messages are ignored', async () => {
    const { frame } = await openMap();
    const win = frame.contentWindow;
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
    fromFrame(frame, { type: 'member-map:selected', key: HARRIS.key }, { source: win });
    expect(screen.getByText('Harris Family').closest('li')).not.toHaveAttribute('aria-current');
  });

  test('the search does not narrow the map once the grid is put away', async () => {
    const { post } = await openMap();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'harris' } });
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    const now = screen.getByTitle('Member Map');
    expect(now).toBeInTheDocument();
    expect(post).toHaveBeenLastCalledWith({ type: 'member-map:filter', keys: null }, ORIGIN);
  });
});

describe('DirectoryView — Member Map tab', () => {
  test('the tab opens the map', async () => {
    vi.stubGlobal('fetch', vi.fn(url => {
      if (url.startsWith('/api/member-map')) return respond(data());
      if (url.startsWith('/api/work/directory')) return respond({ success: true, filled: 0, total: 0, lines: {} });
      if (url.startsWith('/api/records/directory')) return respond({ success: true, rows: [] });
      return respond({ success: false });
    }));
    render(<DirectoryView />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Member Map' }));
    expect(screen.getByRole('tab', { name: 'Member Map' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByTitle('Member Map')).toBeInTheDocument();
  });
});
