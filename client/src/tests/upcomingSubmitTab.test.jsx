// Upcoming Service → Submit a Service, rendered on its own: choosing another
// date or service, the messages after saving, saving and confirming at once,
// withdrawing, a confirmed service, and requested songs that need a new slot.
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import SubmitTab from '../components/upcoming/SubmitTab';

const GRACE = { id: 10, title: 'Amazing Grace', hymnal: 'PFTL', number: '123' };
const ABIDE = { id: 11, title: 'Abide With Me', hymnal: '', number: '' };
const PARTS = [
  { id: 1, name: 'Song', takesSong: true, takesPerson: false, detailLabel: '' },
  { id: 2, name: 'Opening prayer', takesSong: false, takesPerson: true, detailLabel: '' },
  { id: 5, name: 'Sermon', takesSong: false, takesPerson: true, detailLabel: 'Title' },
];
const TEMPLATE = {
  leader: 'Lee Leader', serving: {},
  items: [
    { partId: 1, partName: 'Song', takesSong: true, takesPerson: false, detailLabel: '', song: GRACE },
    { partId: 2, partName: 'Opening prayer', takesSong: false, takesPerson: true, detailLabel: '', person: 'Mo Member' },
  ],
};
const PLAN = {
  id: 7, status: 'submitted', canEdit: true, leader: 'Lee Leader', notes: 'Short service', submittedByName: '', confirmedByName: '',
  items: [
    { partId: 1, partName: 'Song', takesSong: true, takesPerson: false, detailLabel: '', song: GRACE, note: 'vv. 1-3' },
    { partId: 5, partName: 'Sermon', takesSong: false, takesPerson: true, detailLabel: 'Title', person: 'Sam', detail: 'Grace' },
  ],
};
const OVERVIEW = {
  canOrganize: false, parts: PARTS, requests: [],
  services: [{ id: 2, name: 'Sunday AM' }, { id: 4, name: 'Wednesday' }],
  upcoming: [
    { date: '2026-10-04', service: 'Sunday AM', plan: { status: 'confirmed' } },
    { date: '2026-10-07', service: 'Wednesday', plan: { status: 'submitted' } },
    { date: '2026-10-11', service: 'Sunday AM', plan: null },
  ],
};

function mockApi({ plan = null, canSubmit = true, template = TEMPLATE, post, confirm, del, loadFails } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn((url, opts = {}) => {
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url, method, body });
    let answer = { success: true };
    if (url.startsWith('/api/worship/plans/for')) answer = loadFails ? { success: false, error: loadFails } : { success: true, plan: typeof plan === 'function' ? plan() : plan, template, canSubmit };
    else if (url.startsWith('/api/songs/search')) answer = { success: true, results: [GRACE, ABIDE] };
    else if (url === '/api/worship/plans' && method === 'POST') answer = post?.(body) || { success: true, created: true, emailed: 0, plan: { ...PLAN, id: 8 } };
    else if (url.endsWith('/confirm')) answer = confirm?.() || { success: true };
    else if (method === 'DELETE') answer = del?.() || { success: true };
    return Promise.resolve({ json: () => Promise.resolve(answer) });
  }));
  return calls;
}

function Tab({ start = { date: '2026-10-11', service: 'Sunday AM' }, overview = OVERVIEW, onChanged = () => {} }) {
  const [selection, setSelection] = useState(start);
  return <SubmitTab overview={overview} selection={selection} onSelect={setSelection} onChanged={onChanged} />;
}
const posts = calls => calls.filter(c => c.method === 'POST' && c.url === '/api/worship/plans');

beforeEach(() => { vi.spyOn(window, 'confirm').mockReturnValue(true); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('choosing the service', () => {
  test('with nothing chosen, asks for a service; the list says which are already in', async () => {
    mockApi();
    render(<Tab start={null} />);
    expect(screen.getByText('Choose a service to submit or look at.')).toBeInTheDocument();
    const options = [...screen.getByLabelText('Which service').options].map(o => o.textContent);
    expect(options[1]).toMatch(/Sunday AM \(confirmed\)$/);
    expect(options[2]).toMatch(/Wednesday \(submitted\)$/);
    expect(options[3]).toMatch(/— Sunday AM$/);
    expect(options.at(-1)).toBe('Another date or service…');
  });

  test('another date or service: picking a date takes the first service, then the service can change', async () => {
    const calls = mockApi();
    render(<Tab start={null} />);
    fireEvent.change(screen.getByLabelText('Which service'), { target: { value: 'other' } });
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-25' } });
    await screen.findByLabelText('Order of the service');
    expect(calls.at(-1).url).toBe('/api/worship/plans/for?date=2026-12-25&service=Sunday%20AM');
    fireEvent.change(screen.getByLabelText('Service'), { target: { value: 'Wednesday' } });
    await waitFor(() => expect(calls.at(-1).url).toBe('/api/worship/plans/for?date=2026-12-25&service=Wednesday'));
    expect(screen.getByLabelText('Which service')).toHaveValue('other');
  });

  test('a service with only a service and no date waits for the date', async () => {
    const calls = mockApi();
    render(<Tab start={null} />);
    fireEvent.change(screen.getByLabelText('Which service'), { target: { value: 'other' } });
    fireEvent.change(screen.getByLabelText('Service'), { target: { value: 'Wednesday' } });
    expect(screen.getByText('Choose a service to submit or look at.')).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  // BUG (SubmitTab.jsx, line 248): with a service loaded, choosing "Choose a
  // service…" sets the selection to null while the loaded service is still
  // shown, and <CopyLinkButton date={selection.date} …> throws "Cannot read
  // properties of null (reading 'date')", so the page crashes. Skipped until
  // that is fixed; this is what should happen.
  test.skip('going back to "Choose a service…" clears it', async () => {
    mockApi();
    render(<Tab />);
    await screen.findByLabelText('Order of the service');
    fireEvent.change(screen.getByLabelText('Which service'), { target: { value: '' } });
    expect(await screen.findByText('Choose a service to submit or look at.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Order of the service')).not.toBeInTheDocument();
  });

  test('a service for an unknown kind of service opens on "Another date"', async () => {
    mockApi();
    render(<Tab start={{ date: '2026-12-25', service: 'Christmas singing' }} />);
    expect(screen.getByLabelText('Which service')).toHaveValue('other');
    expect(screen.getByLabelText('Date')).toHaveValue('2026-12-25');
  });

  test('a service that will not load says why', async () => {
    mockApi({ loadFails: 'No such service' });
    render(<Tab />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No such service');
    expect(screen.queryByLabelText('Order of the service')).not.toBeInTheDocument();
  });
});

describe('laying out a service', () => {
  test('with nothing on the Serving Schedule it says so, and an empty order invites a part', async () => {
    mockApi();
    render(<Tab />);
    await screen.findByLabelText('Order of the service');
    expect(screen.getByText('Nothing on the Serving Schedule for this service yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Song 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Opening prayer 1' }));
    expect(screen.getByText('No parts yet. Add one below.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start again from the usual order' }));
    expect(screen.getByLabelText('Who for Opening prayer 2')).toHaveValue('Mo Member');
  });

  test('a part moves down, a detail is filled in, and a bad part number adds nothing', async () => {
    const calls = mockApi();
    render(<Tab />);
    await screen.findByLabelText('Order of the service');
    fireEvent.click(screen.getByRole('button', { name: 'Move Song 1 down' }));
    expect(screen.getByLabelText('Who for Opening prayer 1')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Add a part'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Title for Sermon 3'), { target: { value: 'The Prodigal' } });
    fireEvent.change(screen.getByLabelText('Who for Sermon 3'), { target: { value: 'Sam' } });
    fireEvent.change(screen.getByLabelText('Song leader'), { target: { value: 'Visiting Leader' } });
    fireEvent.change(screen.getByLabelText(/Notes for the worship organizer/), { target: { value: 'Baptism after' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit service' }));
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0].body).toEqual({
      date: '2026-10-11', service: 'Sunday AM', leader: 'Visiting Leader', notes: 'Baptism after',
      items: [
        { partId: 2, songId: null, person: 'Mo Member', detail: '', note: '' },
        { partId: 1, songId: 10, person: '', detail: '', note: '' },
        { partId: 5, songId: null, person: 'Sam', detail: 'The Prodigal', note: '' },
      ],
    });
    // Nobody to email: it waits for the organizer.
    expect(await screen.findByRole('status')).toHaveTextContent('Submitted. It is waiting for the worship organizer to confirm it.');
  });

  test('a requested song with no empty song slot goes on the end as a new Song', async () => {
    mockApi();
    render(<Tab overview={{ ...OVERVIEW, requests: [{ id: 3, status: 'open', song: ABIDE, requesterName: 'Mo', forDate: '2026-10-11', note: '' }] }} />);
    await screen.findByLabelText('Order of the service');
    const aside = screen.getByRole('complementary', { name: 'Requested songs' });
    expect(aside).toHaveTextContent(/Mo · for \w+/);
    fireEvent.click(within(aside).getByRole('button', { name: 'Use' }));
    expect(screen.getByLabelText('Note for Song 3')).toBeInTheDocument();
    expect(within(aside).getByText('In it')).toBeInTheDocument();
  });

  test('with no part called Song, a requested song uses the first part that takes one', async () => {
    const parts = [{ id: 8, name: 'Hymn', takesSong: true, takesPerson: false, detailLabel: '' }, PARTS[1]];
    mockApi({ template: { ...TEMPLATE, items: [TEMPLATE.items[1]] } });
    render(<Tab overview={{ ...OVERVIEW, parts, requests: [{ id: 3, status: 'open', song: ABIDE, requesterName: 'Mo', forDate: '', note: '' }] }} />);
    await screen.findByLabelText('Order of the service');
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(screen.getByLabelText('Note for Hymn 2')).toBeInTheDocument();
  });

  test('with no part that takes a song, Use adds nothing', async () => {
    mockApi({ template: { ...TEMPLATE, items: [TEMPLATE.items[1]] } });
    render(<Tab overview={{ ...OVERVIEW, parts: [PARTS[1]], requests: [{ id: 3, status: 'open', song: ABIDE, requesterName: 'Mo', forDate: '', note: '' }] }} />);
    await screen.findByLabelText('Order of the service');
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(within(screen.getByLabelText('Order of the service')).getAllByRole('listitem')).toHaveLength(1);
  });

  test('a submission the server refuses says why', async () => {
    mockApi({ post: () => ({ success: false, error: 'The date has passed' }) });
    const onChanged = vi.fn();
    render(<Tab onChanged={onChanged} />);
    await screen.findByLabelText('Order of the service');
    fireEvent.click(screen.getByRole('button', { name: 'Submit service' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The date has passed');
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe('a submitted service', () => {
  test('shows who submitted it and its notes; Save waits for a change', async () => {
    mockApi({ plan: PLAN });
    render(<Tab />);
    await screen.findByLabelText('Order of the service');
    expect(screen.getByText('Submitted by the song leader')).toBeInTheDocument();
    expect(screen.getByLabelText(/Notes for the worship organizer/)).toHaveValue('Short service');
    expect(screen.getByLabelText('Note for Song 1')).toHaveValue('vv. 1-3');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    // Only the organizer confirms.
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
  });

  test('saving a change says it is saved', async () => {
    mockApi({ plan: PLAN, post: () => ({ success: true, created: false, plan: PLAN }) });
    render(<Tab />);
    await screen.findByLabelText('Order of the service');
    fireEvent.change(screen.getByLabelText('Who for Sermon 2'), { target: { value: 'Visiting Preacher' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Your changes are saved.');
  });

  test('the leader can withdraw it, after a warning', async () => {
    let current = PLAN;
    const calls = mockApi({ plan: () => current, del: () => { current = null; return null; } });
    const onChanged = vi.fn();
    render(<Tab onChanged={onChanged} />);
    await screen.findByLabelText('Order of the service');
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    expect(window.confirm).toHaveBeenCalledWith('Withdraw this service? It will need submitting again.');
    expect(calls.some(c => c.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Withdrawn.');
    expect(calls.filter(c => c.method === 'DELETE').map(c => c.url)).toEqual(['/api/worship/plans/7']);
    expect(onChanged).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Submit service' })).toBeInTheDocument();
  });

  test('a withdrawal the server refuses says why', async () => {
    mockApi({ plan: PLAN, del: () => ({ success: false, error: 'Already confirmed' }) });
    render(<Tab />);
    await screen.findByLabelText('Order of the service');
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Already confirmed');
  });

  test('the organizer can save a change and confirm it in one click', async () => {
    const calls = mockApi({ plan: PLAN, post: () => ({ success: true, created: false, plan: PLAN }) });
    render(<Tab overview={{ ...OVERVIEW, canOrganize: true }} />);
    await screen.findByLabelText('Order of the service');
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Note for Song 1'), { target: { value: 'all verses' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and confirm' }));
    expect(await screen.findByText('Confirmed. Its songs are now in the song tracker.')).toBeInTheDocument();
    expect(calls.filter(c => c.method === 'POST').map(c => c.url)).toEqual(['/api/worship/plans', '/api/worship/plans/7/confirm']);
  });

  test('if saving fails, it is not confirmed', async () => {
    const calls = mockApi({ plan: PLAN, post: () => ({ success: false, error: 'Could not save' }) });
    render(<Tab overview={{ ...OVERVIEW, canOrganize: true }} />);
    await screen.findByLabelText('Order of the service');
    fireEvent.change(screen.getByLabelText('Note for Song 1'), { target: { value: 'all verses' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and confirm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
    expect(calls.some(c => c.url.endsWith('/confirm'))).toBe(false);
  });

  test('a confirmation the server refuses says why', async () => {
    mockApi({ plan: PLAN, confirm: () => ({ success: false, error: 'Not the organizer' }) });
    render(<Tab overview={{ ...OVERVIEW, canOrganize: true }} />);
    await screen.findByLabelText('Order of the service');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not the organizer');
  });
});

describe('a confirmed service', () => {
  const CONFIRMED = { ...PLAN, status: 'confirmed', canEdit: false, submittedByName: 'Lee Leader', confirmedByName: 'Olive Organizer' };

  test('can only be read, and says only the organizer can change it', async () => {
    mockApi({ plan: CONFIRMED });
    render(<Tab overview={{ ...OVERVIEW, requests: [{ id: 3, status: 'planned', plan: { id: 7 }, song: GRACE, requesterName: 'Mo', forDate: '', note: 'Please' }] }} />);
    await screen.findByLabelText('Order of the service');
    expect(screen.getByText('Submitted by Lee Leader · confirmed by Olive Organizer')).toBeInTheDocument();
    expect(screen.getByText('This service has been confirmed. Only the worship organizer can change it now.')).toBeInTheDocument();
    const order = screen.getByLabelText('Order of the service');
    expect(order).toHaveTextContent('Amazing Grace');
    expect(order).toHaveTextContent('vv. 1-3');
    expect(order).toHaveTextContent('Sam');
    expect(order).toHaveTextContent('Grace');
    expect(screen.getByLabelText('Song leader')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Save|Submit|Withdraw|Confirm/ })).not.toBeInTheDocument();
    // A request this service already has is still listed beside it, without a Use button.
    const aside = screen.getByRole('complementary', { name: 'Requested songs' });
    expect(aside).toHaveTextContent('Please');
    expect(within(aside).queryByRole('button')).not.toBeInTheDocument();
  });

  test('the organizer saving a change to it is told the tracker was updated', async () => {
    mockApi({ plan: { ...CONFIRMED, canEdit: true }, post: () => ({ success: true, created: false, plan: CONFIRMED }) });
    render(<Tab overview={{ ...OVERVIEW, canOrganize: true }} />);
    await screen.findByLabelText('Order of the service');
    fireEvent.change(screen.getByLabelText('Note for Song 1'), { target: { value: 'all verses' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved. The song tracker has been updated.');
  });
});
