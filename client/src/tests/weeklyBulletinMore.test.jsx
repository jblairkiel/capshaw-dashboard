// The weekly newsletter, more of the screen: every typed box reaching the
// save, a refused save, exporting (saved first when it can be written),
// moving week by week, the empty states of the parts filled in from the
// site, and more of the email panel.
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import WeeklyBulletinView from '../components/WeeklyBulletinView';

function bulletinFor(overrides = {}) {
  return {
    sunday: '2026-05-03', sundayLabel: 'May 3, 2026', saved: false, carriedFrom: null,
    quote: 'Let us not become weary', quoteRef: 'Gal. 6:9',
    reminders: [],
    prayer: { updates: [], ongoing: [], shutIns: [], pregnancies: [], evangelists: [] },
    lastWeek: { sunday: null, wednesday: null, offering: '', building: '' },
    anniversaries: [], birthdays: [],
    groups: [{ name: 'Group 1', email: 'group1@example.org', leader: '', note: '' }],
    dutyRoster: { sunday: { dates: ['2026-05-03'], jobs: [] }, wednesday: { dates: ['bad-date'], jobs: [{ job: 'Speaker', names: ['Sam'] }] } },
    leadership: { elders: [], deacons: [] },
    contacts: { groups: [] },
    ...overrides,
  };
}

function mockApi({ bulletin = bulletinFor(), put, lists, sent = [], listsFail } = {}) {
  const calls = [];
  const reply = body => Promise.resolve({ json: () => Promise.resolve(body) });
  vi.stubGlobal('fetch', vi.fn((url, options = {}) => {
    const method = options.method || 'GET';
    calls.push({ url, method, body: options.body ? JSON.parse(options.body) : null });
    if (url.endsWith('/mail-lists')) return listsFail ? reply({ success: false, error: listsFail }) : reply({ success: true, lists });
    if (url.endsWith('/emails')) return reply({ success: true, sent });
    if (url.endsWith('/email')) return reply({ success: true, queued: 1, list: { key: 'elders', name: 'Elders' }, sent: [{ list: 'elders', count: 1, at: 'whenever' }] });
    if (method === 'PUT') return reply(put ? put() : { success: true, bulletin: { ...bulletin, saved: true } });
    return reply({ success: true, bulletin });
  }));
  return calls;
}
const puts = calls => calls.filter(c => c.method === 'PUT');

beforeEach(() => { vi.stubGlobal('location', { href: 'http://localhost:3000/', origin: 'http://localhost:3000' }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('typing the newsletter', () => {
  test('every box goes into the save, and the button says Saved after', async () => {
    const calls = mockApi();
    render(<WeeklyBulletinView canWrite />);
    await screen.findByText('May 3, 2026');
    const box = label => screen.getByText(label, { selector: 'span' }).closest('label').querySelector('input, textarea');
    fireEvent.change(box('Updates'), { target: { value: 'New baby boy' } });
    fireEvent.change(box('Shut-Ins'), { target: { value: 'Opaline Thrush' } });
    fireEvent.change(box('Pregnancies'), { target: { value: 'Ann – June (girl)' } });
    fireEvent.change(box('Evangelists We Support'), { target: { value: 'Tom – Kenya' } });
    fireEvent.change(box('Quote'), { target: { value: 'Rejoice always' } });
    fireEvent.change(screen.getByPlaceholderText('Gal. 6:9'), { target: { value: '1 Thess. 5:16' } });
    fireEvent.change(screen.getByPlaceholderText('$7,125'), { target: { value: '$5,000' } });
    fireEvent.change(screen.getByPlaceholderText('$87,450 (35%)'), { target: { value: '$90,000 (36%)' } });
    fireEvent.change(box('Leader'), { target: { value: 'Hollis Rook' } });
    fireEvent.change(box('Coming up'), { target: { value: 'Singing on the 10th' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'Saved' })).toBeInTheDocument();
    expect(puts(calls)[0].body).toEqual({
      quote: 'Rejoice always', quote_ref: '1 Thess. 5:16',
      updates: 'New baby boy', ongoing: '', shut_ins: 'Opaline Thrush', pregnancies: 'Ann – June (girl)', evangelists: 'Tom – Kenya',
      offering: '$5,000', building: '$90,000 (36%)',
      group_notes: { 'group-1': { leader: 'Hollis Rook', note: 'Singing on the 10th' } },
    });
    // Typing again means it is no longer saved.
    fireEvent.change(box('Updates'), { target: { value: 'New baby girl' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  test('a save the server refuses shows why', async () => {
    mockApi({ put: () => ({ success: false, error: 'The newsletter is locked' }) });
    render(<WeeklyBulletinView canWrite />);
    await screen.findByText('May 3, 2026');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The newsletter is locked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('an answer that is not JSON gives a plain error', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('html')) })));
    render(<WeeklyBulletinView canWrite />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });
});

describe('exporting', () => {
  test('saves what is typed first, then opens the file', async () => {
    const calls = mockApi();
    render(<WeeklyBulletinView canWrite />);
    await screen.findByText('May 3, 2026');
    fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));
    await waitFor(() => expect(window.location.href).toMatch(/^\/api\/bulletin\/\d{4}-\d{2}-\d{2}\/export\.pdf$/));
    expect(puts(calls)).toHaveLength(1);
    // Already saved: the Word export does not save again.
    fireEvent.click(screen.getByRole('button', { name: 'Export Word' }));
    await waitFor(() => expect(window.location.href).toMatch(/export\.docx$/));
    expect(puts(calls)).toHaveLength(1);
  });

  test('somebody who only reads it exports without saving', async () => {
    const calls = mockApi();
    render(<WeeklyBulletinView />);
    await screen.findByText('May 3, 2026');
    fireEvent.click(screen.getByRole('button', { name: 'Export Word' }));
    await waitFor(() => expect(window.location.href).toMatch(/export\.docx$/));
    expect(puts(calls)).toEqual([]);
  });
});

describe('moving between weeks', () => {
  test('back a week, forward a week, and back to this week', async () => {
    const calls = mockApi();
    render(<WeeklyBulletinView canWrite />);
    await screen.findByText('May 3, 2026');
    const sunday = calls[0].url.split('/').pop();
    const shift = days => { const d = new Date(`${sunday}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
    expect(new Date(`${sunday}T00:00:00Z`).getUTCDay()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    await waitFor(() => expect(calls.at(-1).url).toBe(`/api/bulletin/${shift(-7)}`));
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    await waitFor(() => expect(calls.at(-1).url).toBe(`/api/bulletin/${shift(7)}`));
    fireEvent.click(screen.getByRole('button', { name: 'This week' }));
    await waitFor(() => expect(calls.at(-1).url).toBe(`/api/bulletin/${sunday}`));
  });

  test('clearing the date box stays on the week', async () => {
    const calls = mockApi();
    render(<WeeklyBulletinView canWrite />);
    await screen.findByText('May 3, 2026');
    fireEvent.change(screen.getByLabelText('Week of'), { target: { value: '' } });
    expect(calls.filter(c => c.method === 'GET')).toHaveLength(1);
  });
});

describe('filled in from the site', () => {
  test('each part says when it has nothing, and a roster date it cannot read is left off', async () => {
    mockApi();
    render(<WeeklyBulletinView canWrite />);
    await screen.findByText('May 3, 2026');
    expect(screen.getByText('Not written yet, and there is no earlier week to carry forward from.')).toBeInTheDocument();
    expect(screen.getByText('Nothing on the announcement board for the next five weeks.')).toBeInTheDocument();
    expect(screen.getByText('No attendance recorded for last week yet.')).toBeInTheDocument();
    expect(screen.getAllByText('None this week.')).toHaveLength(2);
    expect(screen.getByText('No elders recorded.')).toBeInTheDocument();
    expect(screen.getByText('No deacons recorded.')).toBeInTheDocument();
    expect(screen.getByText('No distribution groups.')).toBeInTheDocument();
    expect(screen.getByText('• Speaker, : Sam')).toBeInTheDocument();
  });

  test('Wednesday attendance and the key contacts are listed', async () => {
    mockApi({ bulletin: bulletinFor({ lastWeek: { sunday: null, wednesday: 88, offering: '' }, contacts: { groups: [{ label: 'Elders', email: 'elders@example.org' }] } }) });
    render(<WeeklyBulletinView canWrite />);
    await screen.findByText('May 3, 2026');
    expect(screen.getByText('• Wednesday attendance: 88')).toBeInTheDocument();
    expect(screen.queryByText(/Sunday attendance/)).not.toBeInTheDocument();
    expect(screen.getByText('• Elders: elders@example.org')).toBeInTheDocument();
  });
});

describe('the email panel', () => {
  const LISTS = [
    { key: 'elders', name: 'Elders', reachable: 1, missing: 1 },
    { key: 'nobody', name: 'Nobody', reachable: 0, missing: 2 },
  ];

  test('without Announcements, starts on the first list; one person, one missing', async () => {
    mockApi({ lists: LISTS });
    render(<WeeklyBulletinView canWrite />);
    fireEvent.click(await screen.findByRole('button', { name: 'Email newsletter' }));
    const panel = screen.getByRole('region', { name: 'Email newsletter' });
    expect(within(panel).getByText('Loading lists…')).toBeInTheDocument();
    expect(await within(panel).findByRole('button', { name: 'Send to 1 person' })).toBeInTheDocument();
    expect(within(panel).getByRole('option', { name: 'Elders (1 address)' })).toBeInTheDocument();
    expect(panel).toHaveTextContent('1 on this list has no email address and will not get it.');
    fireEvent.change(within(panel).getByRole('combobox'), { target: { value: 'nobody' } });
    expect(within(panel).getByRole('button', { name: 'Nobody on this list has an email address' })).toBeDisabled();
  });

  test('sending again to a list, and the result for one person', async () => {
    mockApi({ lists: LISTS, sent: [{ list: 'elders', count: 2, at: 'not a time' }] });
    render(<WeeklyBulletinView canWrite />);
    fireEvent.click(await screen.findByRole('button', { name: 'Email newsletter' }));
    const panel = screen.getByRole('region', { name: 'Email newsletter' });
    // An outbox time it cannot read is shown as it came.
    expect(await within(panel).findByText(/This week already went to Elders \(2\) on not a time\./)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Send again to 1 person' }));
    expect(await within(panel).findByText(/Queued for 1 person on Elders/)).toBeInTheDocument();
    expect(panel).toHaveTextContent('Sent this week: Elders (1)');
    expect(within(panel).queryByText(/already went to/)).not.toBeInTheDocument();
  });

  test('an earlier send to a list no longer offered is named by its key', async () => {
    mockApi({ lists: LISTS, sent: [{ list: 'old-list', count: 7, at: '2026-05-01 14:00:00' }] });
    render(<WeeklyBulletinView canWrite />);
    fireEvent.click(await screen.findByRole('button', { name: 'Email newsletter' }));
    const panel = screen.getByRole('region', { name: 'Email newsletter' });
    expect(await within(panel).findByText('Sent this week: old-list (7)')).toBeInTheDocument();
  });

  test('lists that cannot be read say why, and the panel closes', async () => {
    mockApi({ listsFail: 'Mail is not set up' });
    render(<WeeklyBulletinView canWrite />);
    fireEvent.click(await screen.findByRole('button', { name: 'Email newsletter' }));
    const panel = screen.getByRole('region', { name: 'Email newsletter' });
    expect(await within(panel).findByText('Mail is not set up')).toBeInTheDocument();
    expect(within(panel).queryByText('Loading lists…')).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Email newsletter' })).not.toBeInTheDocument();
  });

  test('if saving first fails, nothing is sent', async () => {
    const calls = mockApi({ lists: LISTS, put: () => ({ success: false, error: 'Could not save' }) });
    render(<WeeklyBulletinView canWrite />);
    fireEvent.click(await screen.findByRole('button', { name: 'Email newsletter' }));
    const panel = screen.getByRole('region', { name: 'Email newsletter' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Send to 1 person' }));
    expect(await within(panel).findByText('Could not save')).toBeInTheDocument();
    expect(calls.some(c => c.url.endsWith('/email'))).toBe(false);
  });
});
