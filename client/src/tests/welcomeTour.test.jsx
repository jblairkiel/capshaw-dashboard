import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import WelcomeTour from '../components/WelcomeTour';
import TourReportView from '../components/TourReportView';
import { tourStepsFor, deviceFor, stepTitle } from '../lib/tour';
import { AREAS } from '../lib/roles';

// The tour runs in the browser; the server only keeps the record. These check
// when it is offered, that it walks profile → the site → How It Works, and
// what it tells the server along the way.

const MEMBER = { id: 7, name: 'Ruth Adams', role: 'approved' };

function mockTour(tour, extra = {}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    let body = { success: true };
    if (url === '/api/tour/state') body = { success: true, tour };
    else if (url === '/api/tour/runs' && opts.method === 'POST') body = { success: true, saved: true, runId: 41, kind: 'first' };
    else if (extra[url]) body = extra[url];
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const posts = (fetchMock, path) => fetchMock.mock.calls
  .filter(([url, opts]) => url === `/api/tour${path}` && opts?.method === 'POST')
  .map(([, opts]) => JSON.parse(opts.body));

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('the steps', () => {
  test('a member with no roles: profile, then the pages everybody uses, then How It Works', () => {
    const steps = tourStepsFor(MEMBER);
    expect(steps[0]).toMatchObject({ id: 'profile', section: 'profile', page: 'profile' });
    expect(steps.filter(s => s.section === 'roles')).toEqual([]);
    expect(steps[1]).toMatchObject({ id: 'my-week', section: 'common' });
    expect(steps.at(-1)).toMatchObject({ id: 'replay', section: 'end', page: 'how-it-works', target: 'replay-tour' });
  });

  test('a member\'s roles come next, one stop per page they look after, before the common pages', () => {
    const steps = tourStepsFor({ ...MEMBER, areas: ['songs', 'worship-order', 'bulletin', 'summary-report'] });
    const roles = steps.filter(s => s.section === 'roles');
    expect(roles.map(s => s.id)).toEqual(['role-upcoming', 'role-bulletin', 'role-record-keeping']);
    expect(roles.map(s => s.page)).toEqual(['upcoming', 'bulletin', 'record-keeping']);
    // Two areas on one page share its stop, each with what it lets them do.
    expect(roles[0].body).toHaveLength(2);
    expect(roles[0].body.join(' ')).toContain('Song Tracker');
    expect(roles[0].body.join(' ')).toContain('Worship Organizer');
    // Profile, then roles, then common, then the end.
    expect(steps.map(s => s.section)).toEqual([
      'profile', 'roles', 'roles', 'roles', ...Array(steps.length - 5).fill('common'), 'end',
    ]);
    // Only areas they hold: nothing for the directory, say.
    expect(steps.map(s => s.id)).not.toContain('role-directory');
  });

  test('an admin gets the admin pages and one step for everything else, not a stop per area', () => {
    const steps = tourStepsFor({ ...MEMBER, role: 'admin' });
    const roles = steps.filter(s => s.section === 'roles');
    expect(roles.map(s => s.id)).toEqual(['role-admin-access', 'role-admin-tour', 'role-admin-areas']);
    expect(roles[2].body[0]).toContain(AREAS[0].label);
  });

  test('every step id is one the server accepts, and none repeats', () => {
    const everyone = [
      ...tourStepsFor(MEMBER),
      ...tourStepsFor({ ...MEMBER, areas: AREAS.map(a => a.id) }),
      ...tourStepsFor({ ...MEMBER, role: 'admin' }),
    ];
    for (const s of everyone) expect(s.id).toMatch(/^[a-z][a-z-]{0,39}$/);
    const holdsAll = tourStepsFor({ ...MEMBER, areas: AREAS.map(a => a.id) }).map(s => s.id);
    expect(new Set(holdsAll).size).toBe(holdsAll.length);
    // Every area has a stop.
    const covered = tourStepsFor({ ...MEMBER, areas: AREAS.map(a => a.id) }).filter(s => s.section === 'roles').flatMap(s => s.body).join(' ');
    for (const a of AREAS) expect(covered).toContain(a.label);
    expect(stepTitle('profile')).toBe('Start with your profile');
    expect(stepTitle('role-bulletin')).toBe('Role: Weekly Newsletter');
    expect(stepTitle('gone')).toBe('gone');
  });

  test('the device comes from the width of the screen', () => {
    expect(deviceFor(390)).toBe('phone');
    expect(deviceFor(800)).toBe('tablet');
    expect(deviceFor(1440)).toBe('computer');
    expect(deviceFor(undefined)).toBe('');
  });
});

describe('WelcomeTour', () => {
  test('offers the tour when the server says it is due, and Not now puts it off', async () => {
    const fetchMock = mockTour({ counted: true, status: 'due', autoStart: 'welcome', resume: null });
    render(<WelcomeTour user={MEMBER} goTo={vi.fn()} />);
    expect(await screen.findByRole('dialog', { name: 'Welcome to the member portal' })).toBeInTheDocument();
    await waitFor(() => expect(posts(fetchMock, '/prompt')).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posts(fetchMock, '/postpone')).toHaveLength(1);
  });

  test('No thanks turns it down', async () => {
    const fetchMock = mockTour({ counted: true, status: 'due', autoStart: 'welcome', resume: null });
    render(<WelcomeTour user={MEMBER} goTo={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'No thanks' }));
    expect(posts(fetchMock, '/decline')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('nothing is asked or offered for an admin viewing as a member, or for a pending account', async () => {
    const fetchMock = mockTour({ counted: true, status: 'due', autoStart: 'welcome', resume: null });
    render(<WelcomeTour user={MEMBER} impersonatedBy={{ id: 1, name: 'Admin' }} goTo={vi.fn()} />);
    render(<WelcomeTour user={{ ...MEMBER, role: 'pending' }} goTo={vi.fn()} />);
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('nothing is offered when the server has nothing to say', async () => {
    mockTour(undefined);
    render(<WelcomeTour user={MEMBER} goTo={vi.fn()} />);
    await act(async () => {});
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('walks from the profile through the site to How It Works, telling the server each step', async () => {
    const fetchMock = mockTour({ counted: true, status: 'due', autoStart: 'welcome', resume: null });
    const goTo = vi.fn();
    const steps = tourStepsFor(MEMBER);
    render(<WelcomeTour user={MEMBER} goTo={goTo} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start the tour' }));

    expect(await screen.findByRole('heading', { name: 'Start with your profile' })).toBeInTheDocument();
    expect(goTo).toHaveBeenLastCalledWith('profile');
    expect(screen.getByText(`Welcome tour · step 1 of ${steps.length} · Your profile`)).toBeInTheDocument();
    const [started] = posts(fetchMock, '/runs');
    expect(started).toMatchObject({ source: 'first-sign-in', stepsTotal: steps.length });
    expect(posts(fetchMock, '/runs/41/step')[0]).toMatchObject({ step: 'profile', index: 0, arrived: true });

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(goTo).toHaveBeenLastCalledWith('my-week');
    expect(posts(fetchMock, '/runs/41/step').at(-1)).toMatchObject({ step: 'my-week', index: 1, arrived: true, back: false });

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(goTo).toHaveBeenLastCalledWith('profile');
    expect(posts(fetchMock, '/runs/41/step').at(-1)).toMatchObject({ step: 'profile', back: true });

    for (let i = 0; i < steps.length - 1; i++) fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('heading', { name: 'Take the tour again any time' })).toBeInTheDocument();
    expect(goTo).toHaveBeenLastCalledWith('how-it-works');

    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(posts(fetchMock, '/runs/41/finish')[0]).toMatchObject({ outcome: 'completed', step: 'replay', index: steps.length - 1 });
    expect(screen.queryByRole('dialog', { name: 'Welcome tour' })).toBeNull();
  });

  test('time on a step is counted only while the page is in view', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const fetchMock = mockTour({ counted: true, status: 'due', autoStart: 'welcome', resume: null });
      render(<WelcomeTour user={MEMBER} goTo={vi.fn()} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Start the tour' }));
      await screen.findByRole('heading', { name: 'Start with your profile' });

      vi.setSystemTime(Date.now() + 20_000);
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(posts(fetchMock, '/runs/41/step').at(-1)).toMatchObject({ step: 'profile', seconds: 20 });

      vi.setSystemTime(Date.now() + 600_000);   // away: not counted
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));

      vi.setSystemTime(Date.now() + 5_000);
      fireEvent.click(screen.getByRole('button', { name: 'End tour' }));
      expect(posts(fetchMock, '/runs/41/finish')[0]).toMatchObject({ outcome: 'ended-early', step: 'profile', seconds: 5 });
    } finally {
      vi.useRealTimers();
      delete document.visibilityState;
    }
  });

  test('shows a checkpoint timeline of the parts of the tour, and reached steps can be opened from it', async () => {
    mockTour({ counted: true, status: 'due', autoStart: 'welcome', resume: null });
    const goTo = vi.fn();
    render(<WelcomeTour user={{ ...MEMBER, areas: ['bulletin'] }} goTo={goTo} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start the tour' }));
    const timeline = await screen.findByRole('navigation', { name: 'Tour checkpoints' });
    for (const part of ['Your profile', 'Your roles', 'Around the site', 'Take it again']) {
      expect(timeline).toHaveTextContent(part);
    }
    expect(screen.getByRole('button', { name: 'Start with your profile (you are here)' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Announcements (not reached yet)' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('heading', { name: 'You look after: Weekly Newsletter' })).toBeInTheDocument();
    expect(goTo).toHaveBeenLastCalledWith('bulletin');
    expect(timeline).toHaveTextContent('✓ Your profile');

    fireEvent.click(screen.getByRole('button', { name: 'Start with your profile' }));
    expect(screen.getByRole('heading', { name: 'Start with your profile' })).toBeInTheDocument();
    expect(goTo).toHaveBeenLastCalledWith('profile');
    // Still reached, so it can be opened again.
    expect(screen.getByRole('button', { name: 'You look after: Weekly Newsletter' })).toBeEnabled();
  });

  test('outlines what the step is about', async () => {
    mockTour({ counted: true, status: 'due', autoStart: 'welcome', resume: null });
    render(<><div data-tour="profile-self">Me</div><WelcomeTour user={MEMBER} goTo={vi.fn()} /></>);
    fireEvent.click(await screen.findByRole('button', { name: 'Start the tour' }));
    await screen.findByRole('heading', { name: 'Start with your profile' });
    await waitFor(() => expect(screen.getByText('Me')).toHaveClass('tour-highlight'));
    fireEvent.click(screen.getByRole('button', { name: 'End tour' }));
    expect(screen.getByText('Me')).not.toHaveClass('tour-highlight');
  });

  test('offers to carry on with a tour left partway, where it stopped', async () => {
    const fetchMock = mockTour({ counted: true, status: 'started', autoStart: 'resume', resume: { runId: 9, step: 'directory', index: 6, stepsTotal: 12 } });
    const goTo = vi.fn();
    render(<WelcomeTour user={MEMBER} goTo={goTo} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Carry on' }));
    expect(posts(fetchMock, '/runs/9/resume')).toHaveLength(1);
    expect(goTo).toHaveBeenLastCalledWith('directory');
    expect(screen.getByRole('heading', { name: 'Member Directory' })).toBeInTheDocument();
  });

  test('ending a tour left partway records it as ended', async () => {
    const fetchMock = mockTour({ counted: true, status: 'started', autoStart: 'resume', resume: { runId: 9, step: 'groups', index: 7, stepsTotal: 12 } });
    render(<WelcomeTour user={MEMBER} goTo={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'End the tour' }));
    expect(posts(fetchMock, '/runs/9/finish')[0]).toMatchObject({ outcome: 'ended-early', step: 'groups' });
  });

  test('taking it again from the menu starts it there', async () => {
    const fetchMock = mockTour({ counted: true, status: 'completed', autoStart: null, resume: null });
    const goTo = vi.fn();
    const { rerender } = render(<WelcomeTour user={MEMBER} goTo={goTo} request={null} />);
    await act(async () => {});
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(<WelcomeTour user={MEMBER} goTo={goTo} request={{ source: 'menu', at: 1 }} />);
    expect(await screen.findByRole('heading', { name: 'Start with your profile' })).toBeInTheDocument();
    expect(posts(fetchMock, '/runs')[0]).toMatchObject({ source: 'menu' });
  });
});

const REPORT = {
  generatedAt: '2026-12-10T12:00:00.000Z',
  idleMinutes: 30,
  profileItems: [{ id: 'photo', label: 'Photo' }, { id: 'phone', label: 'Phone' }],
  summary: {
    members: 3, offered: 2, started: 2, completed: 1, endedEarly: 1,
    statusCounts: { completed: 1, ended: 1, declined: 1 },
    startRate: 100, completionRate: 50,
    medianActiveSeconds: 245, averageActiveSeconds: 245, medianElapsedSeconds: 400, medianHoursFromApproval: 3,
    averageBackPresses: 1.5, resumes: 1, takenAgain: 1, membersTakingAgain: 1,
    againBySource: { menu: 1 }, devices: { phone: 2, computer: 1 },
    profile: { runs: 1, averageBefore: 1, averageAfter: 2, addedSomething: 1, addedByItem: { photo: 1, phone: 0 }, improvedSinceTour: 0 },
  },
  funnel: [
    { step: 'profile', index: 0, reached: 2, reachedPct: 100, medianSeconds: 120, averageSeconds: 130, opened: 2, stoppedHere: 0 },
    { step: 'directory', index: 6, reached: 1, reachedPct: 50, medianSeconds: 30, averageSeconds: 30, opened: 1, stoppedHere: 1 },
  ],
  members: [
    { id: 2, name: 'Ruth Adams', status: 'completed', prompts: 1, postpones: 0, timesAgain: 1,
      first: { startedAt: '2026-12-09 15:00:00', outcome: 'completed', device: 'phone', activeSeconds: 250, stepsSeen: 12, stepsTotal: 12, lastStep: 'replay' },
      profile: { before: 1, afterTour: 2, now: 2, total: 2, addedDuringTour: ['photo'] } },
    { id: 3, name: 'Tom Baker', status: 'declined', prompts: 1, postpones: 0, timesAgain: 0, first: null,
      profile: { before: null, afterTour: null, now: 0, total: 2, addedDuringTour: [] } },
  ],
};

describe('TourReportView', () => {
  test('shows the totals, each step and each member, and can offer the tour again', async () => {
    const fetchMock = mockTour(null, { '/api/tour/report': { success: true, report: REPORT } });
    render(<TourReportView />);
    expect(await screen.findByRole('heading', { name: 'Welcome Tour' })).toBeInTheDocument();
    expect(screen.getByText('50% of those who started')).toBeInTheDocument();
    expect(screen.getByText('4m 5s')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Member Directory' })).toBeInTheDocument();
    expect(screen.getByText('Photo: added by 1')).toBeInTheDocument();
    expect(screen.getByText('Taken again from the menu under their name: 1')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Tom Baker' })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'declined' } });
    expect(screen.queryByRole('cell', { name: 'Ruth Adams' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Offer again' }));
    await screen.findByText('Tom Baker will be offered the tour the next time they open the portal.');
    expect(fetchMock.mock.calls.some(([url, opts]) => url === '/api/tour/report/3/again' && opts.method === 'POST')).toBe(true);
  });
});
