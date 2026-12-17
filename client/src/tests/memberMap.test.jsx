import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import MemberMap from '../components/MemberMap';
import DirectoryView from '../components/DirectoryView';

// The directory's Member Map tab: the list it falls back to without a Google
// key, the framed map once there is one, asking again while addresses are
// still being looked up, the keeper's notes, and a household leaving itself
// off the map.

afterEach(() => { vi.unstubAllGlobals(); });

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
