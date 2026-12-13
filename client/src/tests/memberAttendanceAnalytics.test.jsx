import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import MemberAttendanceAnalytics from '../components/MemberAttendanceAnalytics';

const STATUSES = [
  { id: 1, label: 'Present', tone: 'blue',   counts_present: 1, sort_order: 0, active: 1 },
  { id: 2, label: 'Sick',    tone: 'orange', counts_present: 0, sort_order: 1, active: 1 },
  { id: 3, label: 'Away',    tone: 'aqua',   counts_present: 0, sort_order: 2, active: 0 },
  { id: 4, label: 'Absent',  tone: 'yellow', counts_present: 0, sort_order: 3, active: 1 },
  { id: 5, label: 'Old',     tone: 'nope',   counts_present: 0, sort_order: 4, active: 0 },
];
const SERVICES = [
  { id: 1, name: 'Sunday AM Worship', weekday: 0, active: 1 },
  { id: 3, name: 'Wednesday Bible Study', weekday: 3, active: 1 },
];
const PEOPLE = [
  { id: 11, name: 'Ada Archer' }, { id: 12, name: 'Bob Baker' }, { id: 13, name: 'Cy Zimmer' }, { id: 14, name: 'Di Young' },
];

const GROUP = {
  success: true, statuses: STATUSES,
  rolls: [
    { date: '2026-09-20', service: 'Sunday AM Worship', counts: { 1: 2, 3: 1 }, present: 2, marked: 3 },
    { date: '2026-09-27', service: 'Sunday AM Worship', counts: { 1: 1, 4: 2 }, present: 1, marked: 3 },
  ],
  totals: { 1: 3, 3: 1, 4: 2 },
  summary: { rolls: 2, marked: 6, present: 3, rate: 50, averagePresent: null, people: 4 },
  members: [
    { id: 11, name: 'Ada Archer', marked: 2, present: 2, rate: 100, lastPresent: '2026-09-27', missedInARow: 0 },
    { id: 12, name: 'Bob Baker',  marked: 2, present: 0, rate: 0, lastPresent: null, missedInARow: 2 },
    { id: 13, name: 'Cy Zimmer',  marked: 2, present: 0, rate: 0, lastPresent: '2026-08-30', missedInARow: 2 },
    { id: 14, name: 'Di Young',   marked: 0, present: 0, rate: null, lastPresent: null, missedInARow: 0 },
    { id: 15, name: 'Ed Ames',    marked: 3, present: 2, rate: null, lastPresent: '2026-09-20', missedInARow: 3 },
  ],
};
const EMPTY_GROUP = {
  success: true, statuses: STATUSES, rolls: [], totals: {},
  summary: { rolls: 0, marked: 0, present: 0, rate: null, averagePresent: null, people: 4 },
  members: [{ id: 14, name: 'Di Young', marked: 0, present: 0, rate: null, lastPresent: null, missedInARow: 0 }],
};
const PERSON = {
  success: true, statuses: STATUSES,
  person: { id: 13, name: 'Cy Zimmer', has_photo: false },
  counts: { 1: 1, 3: 1 },
  summary: { marked: 2, present: 1, rate: 50, notMarked: 3, missedInARow: 1, lastPresent: '2026-09-20' },
  byService: [],
  history: [
    { date: '2026-09-27', service: 'Sunday AM Worship', statusId: 3 },
    { date: '2026-09-20', service: 'Sunday AM Worship', statusId: 1 },
    { date: '2026-09-13', service: 'Sunday AM Worship', statusId: 99 },
  ],
};

function mockApi({ group = GROUP, person = PERSON, roll = { success: true, people: PEOPLE } } = {}) {
  const urls = [];
  vi.stubGlobal('fetch', vi.fn(url => {
    urls.push(url);
    let body;
    if (url.endsWith('/roll')) body = roll;
    else if (url.includes('/analytics/person/')) body = typeof person === 'function' ? person(url) : person;
    else body = typeof group === 'function' ? group(url) : group;
    return Promise.resolve({ json: () => Promise.resolve(body) });
  }));
  return urls;
}

afterEach(() => vi.unstubAllGlobals());

const tile = label => screen.getByText(label).previousSibling;

describe('the whole congregation', () => {
  test('tiles, totals and a chart that names each roll', async () => {
    mockApi();
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByText('Rolls taken')).toBeInTheDocument();
    expect(tile('Rolls taken')).toHaveTextContent('2');
    expect(tile('Present per service')).toHaveTextContent('—');
    expect(tile('On the roll')).toHaveTextContent('4');

    // The split bar names each piece, a retired status included when it was used.
    expect(screen.getByLabelText('Present: 3')).toBeInTheDocument();
    expect(screen.getByLabelText('Away: 1')).toBeInTheDocument();
    const legend = screen.getByRole('list', { name: 'Legend' });
    expect(within(legend).getByText(/Away/)).toHaveTextContent('Away (retired)');
    expect(within(legend).queryByText(/Sick/)).not.toBeInTheDocument();
    // An unused retired status is left out of the totals; an unused active one shows 0.
    expect(screen.queryByText('Old')).not.toBeInTheDocument();
    expect(screen.getByText('Sick').nextSibling).toHaveTextContent('0');

    expect(screen.getByRole('img', { name: 'Marks at each of 2 rolls, by status' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sunday AM Worship: 2 present of 3 marked/ })).toBeInTheDocument();
  });

  test('hovering or focusing a roll shows what it was made of, and leaving hides it', async () => {
    mockApi();
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    const first = await screen.findByRole('button', { name: /2 present of 3 marked/ });
    fireEvent.mouseEnter(first);
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent('Sunday AM Worship');
    expect(tip).toHaveTextContent('Present: 2');
    expect(tip).toHaveTextContent('Away: 1');
    fireEvent.mouseLeave(first);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    const second = screen.getByRole('button', { name: /1 present of 3 marked/ });
    fireEvent.focus(second);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Absent: 2');
    fireEvent.blur(second);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  test('“Not here lately” lists the longest run first, then by name', async () => {
    mockApi();
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    const heading = await screen.findByText('Not here lately');
    const list = heading.parentElement.querySelector('ul');
    const names = within(list).getAllByRole('button').map(b => b.textContent);
    expect(names[0]).toMatch(/Ed Ames3 in a row/);
    expect(names[1]).toMatch(/Bob Baker2 in a row.*not here yet/);
    expect(names[2]).toMatch(/Cy Zimmer2 in a row.*here /);
  });

  test('the member table sorts lowest rate first, or keeps roll order by name; nobody unmarked is listed', async () => {
    mockApi();
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    const table = (await screen.findByText('By member')).closest('.card').querySelector('table');
    const order = () => [...table.querySelectorAll('tbody tr')].map(r => r.querySelector('button').textContent);
    // No rate sorts last.
    expect(order()).toEqual(['Bob Baker', 'Cy Zimmer', 'Ada Archer', 'Ed Ames']);
    expect(within(table).queryByText('Di Young')).not.toBeInTheDocument();
    expect(within(table).getAllByText('—').length).toBeGreaterThan(0);
    fireEvent.change(screen.getByDisplayValue('Lowest rate first'), { target: { value: 'name' } });
    expect(order()).toEqual(['Ada Archer', 'Bob Baker', 'Cy Zimmer', 'Ed Ames']);
  });

  test('an empty window says so, with no chart, no lately list and nobody in the table', async () => {
    mockApi({ group: EMPTY_GROUP });
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    expect(await screen.findByText('No roll has been taken in this window.')).toBeInTheDocument();
    expect(screen.getByText('Nobody has been marked in this window.')).toBeInTheDocument();
    expect(screen.queryByText('Not here lately')).not.toBeInTheDocument();
    expect(tile('Attendance rate')).toHaveTextContent('—');
  });

  test('changing the service or the weeks asks for those numbers', async () => {
    const urls = mockApi();
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    await screen.findByText('Rolls taken');
    expect(urls).toContain('/api/member-attendance/analytics?weeks=13&service=');
    fireEvent.change(screen.getByLabelText('Service'), { target: { value: 'Wednesday Bible Study' } });
    await waitFor(() => expect(urls).toContain('/api/member-attendance/analytics?weeks=13&service=Wednesday%20Bible%20Study'));
    fireEvent.change(screen.getByLabelText('Weeks'), { target: { value: '52' } });
    await waitFor(() => expect(urls).toContain('/api/member-attendance/analytics?weeks=52&service=Wednesday%20Bible%20Study'));
    expect(screen.getByLabelText('Weeks')).toHaveValue('52');
  });

  test('a failed load shows the reason, and the member list failing leaves only “Whole congregation”', async () => {
    mockApi({ group: { success: false, error: 'Not allowed' }, roll: { success: false } });
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    expect(await screen.findByText('Not allowed')).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Member').options).toHaveLength(1);
  });
});

describe('one member', () => {
  test('clicking a name in the table opens that member', async () => {
    const urls = mockApi();
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    const table = (await screen.findByText('By member')).closest('.card');
    fireEvent.click(within(table).getByRole('button', { name: 'Cy Zimmer' }));
    expect(await screen.findByRole('heading', { name: 'Cy Zimmer' })).toBeInTheDocument();
    expect(urls).toContain('/api/member-attendance/analytics/person/13?weeks=13&service=');
    expect(screen.getByLabelText('Member')).toHaveValue('13');
  });

  test('clicking a name under “Not here lately” opens that member', async () => {
    mockApi();
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    const heading = await screen.findByText('Not here lately');
    fireEvent.click(within(heading.parentElement).getByRole('button', { name: /Cy Zimmer/ }));
    expect(await screen.findByText('Missed in a row')).toBeInTheDocument();
  });

  test('shows the last time here, the tiles, how they were marked and every service, with unknown statuses named so', async () => {
    mockApi();
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    await screen.findByText('Rolls taken');
    await waitFor(() => expect(screen.getByLabelText('Member').options).toHaveLength(5));
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: '13' } });
    expect(await screen.findByText(/^Last here /)).toBeInTheDocument();
    expect(tile('Attendance rate')).toHaveTextContent('50%');
    expect(screen.getByText('of the rolls marked').parentElement).toHaveTextContent('1 of 2');
    expect(tile('Rolls not marked on')).toHaveTextContent('3');
    expect(screen.getByLabelText('Away: 1')).toBeInTheDocument();
    // No per-service breakdown when there is none.
    expect(screen.queryByText('By service')).not.toBeInTheDocument();
    const every = screen.getByRole('heading', { name: 'Every service' }).parentElement;
    expect(within(every).getByText('Unknown')).toBeInTheDocument();
    expect(within(every).getByText('Away')).toBeInTheDocument();
  });

  test('a member never marked in the window says so, with an empty bar', async () => {
    mockApi({
      person: {
        ...PERSON, counts: {}, byService: [{ service: 'Sunday AM Worship', marked: 0, present: 0, rate: null }],
        summary: { marked: 0, present: 0, rate: null, notMarked: 2, missedInARow: 0, lastPresent: null }, history: [],
      },
    });
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    await screen.findByText('Rolls taken');
    await waitFor(() => expect(screen.getByLabelText('Member').options).toHaveLength(5));
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: '13' } });
    expect(await screen.findByText('Not marked on any roll in this window.')).toBeInTheDocument();
    expect(screen.getByText('Not marked present in this window')).toBeInTheDocument();
    expect(screen.getByText('By service')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Present: /)).not.toBeInTheDocument();
  });

  test('going back to the whole congregation shows its numbers again', async () => {
    mockApi();
    render(<MemberAttendanceAnalytics services={SERVICES} />);
    await screen.findByText('Rolls taken');
    await waitFor(() => expect(screen.getByLabelText('Member').options).toHaveLength(5));
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: '13' } });
    await screen.findByText('Missed in a row');
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: '' } });
    expect(await screen.findByText('Rolls taken')).toBeInTheDocument();
    expect(screen.queryByText('Missed in a row')).not.toBeInTheDocument();
  });
});
