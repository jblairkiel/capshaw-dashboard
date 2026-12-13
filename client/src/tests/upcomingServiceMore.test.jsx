// Upcoming Service, the whole page: what it shows when the overview cannot be
// read, opening one service from the organizer's email link, the Song Tracker
// tab, a confirmation that fails, and adding a song that is already there.
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import UpcomingServiceView from '../components/UpcomingServiceView';

vi.mock('../components/OrderOfService', () => ({ default: () => <div>Printed order goes here</div> }));
vi.mock('../components/SongTrackerView', () => ({
  default: ({ version, onSubmitService }) => (
    <div>
      <p>Song tracker, version {version}</p>
      <button type="button" onClick={onSubmitService}>Submit a service from the tracker</button>
    </div>
  ),
}));

const PLAN = { id: 7, date: '2026-10-04', service: 'Sunday AM Worship', leader: 'Lee', status: 'submitted', canEdit: true, items: [] };

function overview(over = {}) {
  return {
    success: true, canOrganize: false, parts: [], services: [{ id: 2, name: 'Sunday AM Worship' }, { id: 4, name: 'Wednesday Bible Study' }], requests: [],
    upcoming: [
      { date: '2026-10-04', service: 'Sunday AM Worship', leader: 'Lee', plan: null, canSubmit: false, canEdit: false },
      { date: '2026-10-07', service: 'Wednesday Bible Study', leader: '', plan: null, canSubmit: true, canEdit: false },
    ],
    ...over,
  };
}

function mockApi({ view = overview(), routes = {} } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn((url, opts = {}) => {
    const method = opts.method || 'GET';
    calls.push({ url, method, body: opts.body ? JSON.parse(opts.body) : null });
    let answer;
    for (const [key, fn] of Object.entries(routes)) if (url.startsWith(key)) { answer = fn(url, method); break; }
    if (answer === undefined) {
      if (url === '/api/worship/overview') answer = typeof view === 'function' ? view() : view;
      else if (url.startsWith('/api/worship/plans/for')) answer = { success: true, plan: null, template: { leader: '', serving: {}, items: [] }, canSubmit: true };
      else answer = { success: true };
    }
    return Promise.resolve({ json: () => Promise.resolve(answer) });
  }));
  return calls;
}

function Page(props) {
  const [tab, setTab] = useState(props.tab || 'order');
  return <UpcomingServiceView user={{ id: 4, role: 'approved' }} {...props} tab={tab} onTabChange={setTab} />;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('loading', () => {
  test('says so while loading, and shows the error if the overview cannot be read', async () => {
    mockApi({ view: { success: false, error: 'Worship planning is closed' } });
    render(<Page />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByText('Worship planning is closed')).toBeInTheDocument();
  });

  test('a tab that is not offered falls back to Order of Worship', async () => {
    mockApi();
    render(<UpcomingServiceView user={{ id: 4 }} tab="parts" />);
    expect(await screen.findByRole('tab', { name: 'Order of Worship' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('tab', { name: 'Service Parts' })).not.toBeInTheDocument();
  });

  test('an overview missing its lists still shows the page', async () => {
    mockApi({ view: { success: true } });
    render(<Page tab="service" />);
    expect(await screen.findByText('Choose a service to submit or look at.')).toBeInTheDocument();
  });

  test('a member still waiting for approval is not offered "+ Add a song"', async () => {
    mockApi();
    render(<UpcomingServiceView user={{ id: 4, role: 'pending' }} tab="order" />);
    await screen.findByRole('tab', { name: 'Order of Worship' });
    expect(screen.queryByRole('button', { name: '+ Add a song' })).not.toBeInTheDocument();
  });
});

describe('which service Submit opens on', () => {
  test('the first one the member can still submit', async () => {
    mockApi();
    render(<Page tab="service" />);
    await waitFor(() => expect(screen.getByLabelText('Which service')).toHaveValue('2026-10-07|Wednesday Bible Study'));
  });

  test('the first one coming up, when every one is already in', async () => {
    const view = overview();
    view.upcoming = view.upcoming.map(u => ({ ...u, plan: { ...PLAN, date: u.date, service: u.service } }));
    mockApi({ view });
    render(<Page tab="service" />);
    await waitFor(() => expect(screen.getByLabelText('Which service')).toHaveValue('2026-10-04|Sunday AM Worship'));
  });
});

describe('the organizer\'s email link', () => {
  test('opens that service on Submit a Service', async () => {
    const calls = mockApi({ routes: { '/api/worship/plans/7': () => ({ success: true, plan: PLAN }) } });
    render(<Page initialPlanId={7} />);
    expect(await screen.findByRole('tab', { name: 'Submit a Service', selected: true })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Which service')).toHaveValue('2026-10-04|Sunday AM Worship'));
    expect(calls.some(c => c.url === '/api/worship/plans/7')).toBe(true);
  });

  test('a link to a service that is gone just leaves the page as it was', async () => {
    mockApi({ routes: { '/api/worship/plans/7': () => ({ success: false, error: 'Not found' }) } });
    render(<Page initialPlanId={7} />);
    await screen.findByRole('tab', { name: 'Order of Worship', selected: true });
    expect(screen.queryByText('Not found')).not.toBeInTheDocument();
  });
});

describe('the Song Tracker tab', () => {
  test('shows the tracker, which can send the member to submit a service', async () => {
    mockApi();
    render(<Page tab="tracker" />);
    expect(await screen.findByText('Song tracker, version 0')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Submit a service from the tracker' }));
    expect(await screen.findByRole('tab', { name: 'Submit a Service', selected: true })).toBeInTheDocument();
  });

  test('a song added from the header tells the tracker to read again', async () => {
    mockApi({ routes: { '/api/songs/library': () => ({ success: true, song: { id: 3, title: 'Amazing Grace' }, existing: true }) } });
    render(<Page tab="tracker" />);
    await screen.findByText('Song tracker, version 0');
    fireEvent.click(screen.getByRole('button', { name: '+ Add a song' }));
    fireEvent.change(within(screen.getByRole('dialog', { name: 'Add a song' })).getByLabelText('Title'), { target: { value: 'Amazing Grace' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add song' }));
    expect(await screen.findByRole('status')).toHaveTextContent('“Amazing Grace” is already in the song list.');
    expect(screen.getByText('Song tracker, version 1')).toBeInTheDocument();
    // Changing tab clears the notice.
    fireEvent.click(screen.getByRole('tab', { name: 'Order of Worship' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test('the add-a-song dialog can be closed without adding', async () => {
    mockApi();
    render(<Page />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add a song' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('confirming from Order of Worship', () => {
  test('a confirmation the server refuses is shown as an alert', async () => {
    const view = overview({ canOrganize: true });
    view.upcoming[0] = { ...view.upcoming[0], plan: PLAN };
    mockApi({ view, routes: { '/api/worship/plans/7/confirm': () => ({ success: false, error: 'Already confirmed by someone else' }) } });
    render(<Page />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Already confirmed by someone else');
  });

  test('open song requests are counted on their tab', async () => {
    mockApi({ view: overview({ requests: [{ id: 1, status: 'open' }, { id: 2, status: 'planned' }, { id: 3, status: 'open' }] }) });
    render(<Page />);
    expect(await screen.findByRole('tab', { name: 'Song Requests2' })).toBeInTheDocument();
  });
});
