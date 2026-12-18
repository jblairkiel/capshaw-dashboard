import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import AttendanceView from '../components/AttendanceView';

// More of Attendance: correcting and deleting a record, the form's checks
// and refusals, filtering, and keeping the list of services in order.

const RECORDS = [
  { id: 1, date: '2026-06-07', service: 'Sun AM', count: 140 },
  { id: 2, date: '2026-06-03', service: 'Wed Bible Study', count: 60 },
  { id: 3, date: '2026-05-31', service: 'Sun AM', count: 120 },
];

const TYPES = [
  { id: 1, name: 'Sun AM',          sort_order: 0, active: 1 },
  { id: 2, name: 'Wed Bible Study', sort_order: 1, active: 1 },
  { id: 3, name: 'Gospel Meeting',  sort_order: 2, active: 1 },
];

function mockApi({ records = RECORDS, types = TYPES, write = { success: true }, typesWrite = { success: true } } = {}) {
  const fetchMock = vi.fn((url, options = {}) => {
    const isTypes = String(url).includes('/service_types');
    if (options.method) return Promise.resolve({ json: () => Promise.resolve(isTypes ? typesWrite : write) });
    return Promise.resolve({ json: () => Promise.resolve({ success: true, rows: isTypes ? types : records }) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const ATTENDANCE = { id: 2, role: 'approved', areas: ['attendance'] };
const ADMIN      = { id: 1, role: 'admin' };
const calls = (fetchMock, method, test) => fetchMock.mock.calls.filter(([u, o]) => o?.method === method && test(String(u)));

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the table', () => {
  test('prefers the records with ids once they arrive, and works out the figures from them', async () => {
    mockApi();
    render(<AttendanceView data={[{ date: 'scraped', service: 'Sun AM', count: 1 }]} user={ATTENDANCE} />);
    expect(await screen.findByRole('button', { name: 'Edit Sun AM on 2026-06-07' })).toBeInTheDocument();
    expect(screen.queryByText('scraped')).not.toBeInTheDocument();
    expect(screen.getByText('107')).toBeInTheDocument();      // average of 140, 60, 120
    expect(screen.getByText('Highest').previousSibling).toHaveTextContent('140');
    expect(screen.getByText('Lowest').previousSibling).toHaveTextContent('60');
  });

  test('shows the records even when the page is handed nothing', async () => {
    mockApi();
    render(<AttendanceView data={null} user={ATTENDANCE} />);
    expect(await screen.findByText('2026-06-03')).toBeInTheDocument();
  });

  test('a scraped row with no id offers no Edit', async () => {
    mockApi({ records: [] });
    render(<AttendanceView data={[{ date: '2026-01-04', service: 'Prayer Service', count: 30 }]} user={ATTENDANCE} />);
    await screen.findByText('2026-01-04');
    expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();
    expect(screen.getByText('Prayer Service', { selector: 'span' }).className).toMatch(/bg-purple-100/);
  });

  test('a failed fetch of the records falls back to what the page was handed', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    render(<AttendanceView data={[{ date: '2026-01-04', service: 'Odd one', count: 30 }]} user={ATTENDANCE} />);
    expect(screen.getByText('2026-01-04')).toBeInTheDocument();
    expect(screen.getByText('Odd one', { selector: 'span' }).className).toMatch(/bg-gray-100/);
    await new Promise(r => setTimeout(r, 0));
  });

  test('a filter shows one service and its own figures', async () => {
    mockApi();
    render(<AttendanceView data={[]} user={ATTENDANCE} />);
    await screen.findByText('2026-06-03');
    fireEvent.click(screen.getByRole('button', { name: 'Sun AM' }));
    expect(screen.queryByText('2026-06-03')).not.toBeInTheDocument();
    expect(screen.getByText('130')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('2026-06-03')).toBeInTheDocument();
  });
});

describe('on a phone', () => {
  test('the table scrolls sideways instead of cutting columns off, and the Bar column is left out', async () => {
    mockApi();
    render(<AttendanceView data={null} user={ATTENDANCE} />);
    await screen.findByText('2026-06-03');
    const scroller = screen.getByTestId('attendance-table-scroll');
    expect(scroller.className).toMatch(/overflow-x-auto/);
    const table = within(scroller).getByRole('table');
    expect(table.className).toMatch(/min-w-\[/);
    // The bar repeats the count, so on a phone it is hidden and screen readers skip it.
    const bar = within(table).getByRole('columnheader', { name: 'Bar' });
    expect(bar.className).toMatch(/(^| )hidden( |$)/);
    expect(bar.className).toMatch(/sm:table-cell/);
    const barCell = table.querySelector('tbody td[aria-hidden="true"]');
    expect(barCell.className).toMatch(/(^| )hidden( |$)/);
    // The Edit column has a name for screen readers.
    expect(within(table).getByRole('columnheader', { name: 'Edit' })).toBeInTheDocument();
  });
});

describe('correcting a record', () => {
  test('Edit opens the record and saving PATCHes it', async () => {
    const fetchMock = mockApi();
    render(<AttendanceView data={[]} user={ATTENDANCE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Wed Bible Study on 2026-06-03' }));
    const dialog = screen.getByRole('dialog', { name: 'Correct this record' });
    expect(within(dialog).getByLabelText(/^Count/)).toHaveValue(60);
    fireEvent.change(within(dialog).getByLabelText(/^Count/), { target: { value: '64' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [[url, options]] = calls(fetchMock, 'PATCH', u => u.startsWith('/api/records/attendance/'));
    expect(url).toBe('/api/records/attendance/2');
    expect(JSON.parse(options.body)).toEqual({ date: '2026-06-03', service: 'Wed Bible Study', count: 64 });
  });

  test('a count left blank is saved as nought', async () => {
    const fetchMock = mockApi();
    render(<AttendanceView data={[]} user={ATTENDANCE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Wed Bible Study on 2026-06-03' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Count/), { target: { value: '' } });
    fireEvent.submit(within(dialog).getByRole('button', { name: 'Save' }).closest('form'));
    await waitFor(() => expect(calls(fetchMock, 'PATCH', () => true)).toHaveLength(1));
    expect(JSON.parse(calls(fetchMock, 'PATCH', () => true)[0][1].body).count).toBe(0);
  });

  test('deleting asks first, then deletes', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const fetchMock = mockApi();
    render(<AttendanceView data={[]} user={ATTENDANCE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Sun AM on 2026-06-07' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(confirmSpy).toHaveBeenCalledWith('Delete this attendance record?');
    expect(calls(fetchMock, 'DELETE', () => true)).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(fetchMock, 'DELETE', u => u === '/api/records/attendance/1')).toHaveLength(1);
  });

  test('a refused delete says why', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockApi({ write: { success: false, error: 'Only the attendance area may delete' } });
    render(<AttendanceView data={[]} user={ATTENDANCE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Sun AM on 2026-06-07' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await within(dialog).findByText('Only the attendance area may delete')).toBeInTheDocument();
  });

  test('Cancel closes without saving', async () => {
    const fetchMock = mockApi();
    render(<AttendanceView data={[]} user={ATTENDANCE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Sun AM on 2026-06-07' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls(fetchMock, 'PATCH', () => true)).toHaveLength(0);
  });
});

describe('recording a new count', () => {
  test('a date is needed before anything is sent', async () => {
    const fetchMock = mockApi();
    render(<AttendanceView data={[]} user={ATTENDANCE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record attendance' }));
    const dialog = screen.getByRole('dialog', { name: 'Record attendance' });
    expect(within(dialog).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    fireEvent.submit(within(dialog).getByRole('button', { name: 'Save' }).closest('form'));
    expect(within(dialog).getByText('A date is needed')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', () => true)).toHaveLength(0);
  });

  test('a service is needed too, when none is on the list', async () => {
    const fetchMock = mockApi({ types: [] });
    render(<AttendanceView data={[]} user={ATTENDANCE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record attendance' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Date/), { target: { value: '2026-06-14' } });
    fireEvent.submit(within(dialog).getByRole('button', { name: 'Save' }).closest('form'));
    expect(within(dialog).getByText('A service is needed')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', () => true)).toHaveLength(0);
  });

  test('a refused save says why and can be tried again', async () => {
    mockApi({ write: { success: false, error: 'Already recorded for that service' } });
    render(<AttendanceView data={[]} user={ATTENDANCE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record attendance' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Date/), { target: { value: '2026-06-14' } });
    fireEvent.change(within(dialog).getByLabelText(/^Count/), { target: { value: '12' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Already recorded for that service')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save' })).not.toBeDisabled();
  });

  test('a reply that is not JSON still says something went wrong', async () => {
    vi.stubGlobal('fetch', vi.fn((url, o = {}) => Promise.resolve({
      json: () => (o.method ? Promise.reject(new Error('html')) : Promise.resolve({ success: true, rows: String(url).includes('service_types') ? TYPES : RECORDS })),
    })));
    render(<AttendanceView data={[]} user={ATTENDANCE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record attendance' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Date/), { target: { value: '2026-06-14' } });
    fireEvent.change(within(dialog).getByLabelText(/^Count/), { target: { value: '12' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Something went wrong')).toBeInTheDocument();
  });
});

describe('the list of services', () => {
  async function openList(options) {
    const fetchMock = mockApi(options);
    render(<AttendanceView data={[]} user={ADMIN} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Service types' }));
    const dialog = screen.getByRole('dialog');
    await within(dialog).findByText('Wed Bible Study');
    return { fetchMock, dialog };
  }

  test('moving one down swaps it with the one below, and the ends cannot move further', async () => {
    const { fetchMock, dialog } = await openList();
    expect(within(dialog).getByRole('button', { name: 'Move Sun AM up' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Move Gospel Meeting down' })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Move Sun AM down' }));
    await waitFor(() => expect(calls(fetchMock, 'PATCH', () => true)).toHaveLength(2));
    const patches = calls(fetchMock, 'PATCH', () => true).map(([u, o]) => [u, JSON.parse(o.body)]);
    expect(patches).toEqual([
      ['/api/records/service_types/1', { sort_order: 1 }],
      ['/api/records/service_types/2', { sort_order: 0 }],
    ]);
  });

  test('moving one up swaps it with the one above', async () => {
    const { fetchMock, dialog } = await openList();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move Gospel Meeting up' }));
    await waitFor(() => expect(calls(fetchMock, 'PATCH', () => true)).toHaveLength(2));
    expect(calls(fetchMock, 'PATCH', () => true)[0][0]).toBe('/api/records/service_types/3');
  });

  test('renaming asks for the new name and sends it trimmed', async () => {
    const promptSpy = vi.spyOn(window, 'prompt').mockReturnValue('  Sunday Worship  ');
    const { fetchMock, dialog } = await openList();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename Sun AM' }));
    expect(promptSpy).toHaveBeenCalledWith('What should this service be called?', 'Sun AM');
    await waitFor(() => expect(calls(fetchMock, 'PATCH', () => true)).toHaveLength(1));
    expect(JSON.parse(calls(fetchMock, 'PATCH', () => true)[0][1].body)).toEqual({ name: 'Sunday Worship' });
  });

  test('a rename that is cancelled, blank or unchanged sends nothing', async () => {
    const promptSpy = vi.spyOn(window, 'prompt').mockReturnValueOnce(null).mockReturnValueOnce('   ').mockReturnValueOnce('Sun AM');
    const { fetchMock, dialog } = await openList();
    const rename = within(dialog).getByRole('button', { name: 'Rename Sun AM' });
    fireEvent.click(rename); fireEvent.click(rename); fireEvent.click(rename);
    expect(promptSpy).toHaveBeenCalledTimes(3);
    expect(calls(fetchMock, 'PATCH', () => true)).toHaveLength(0);
  });

  test('a blank name is not added', async () => {
    const { fetchMock, dialog } = await openList();
    const box = within(dialog).getByLabelText(/Add a service/);
    fireEvent.change(box, { target: { value: '   ' } });
    fireEvent.submit(box.closest('form'));
    expect(calls(fetchMock, 'POST', () => true)).toHaveLength(0);
  });

  test('a refused change says why', async () => {
    const { dialog } = await openList({ typesWrite: { success: false, error: 'Admins only' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retire Sun AM' }));
    expect(await within(dialog).findByText('Admins only')).toBeInTheDocument();
  });

  test('an empty list invites the first service', async () => {
    mockApi({ types: [] });
    render(<AttendanceView data={[]} user={ADMIN} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Service types' }));
    expect(within(screen.getByRole('dialog')).getByText(/No services yet/)).toBeInTheDocument();
  });

  test('services with the same place are put in name order', async () => {
    mockApi({ types: [
      { id: 1, name: 'Zeta', sort_order: 0, active: 1 },
      { id: 2, name: 'Alpha', sort_order: 0, active: 1 },
    ] });
    render(<AttendanceView data={[]} user={ADMIN} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Service types' }));
    const dialog = screen.getByRole('dialog');
    await within(dialog).findByText('Zeta');
    const names = within(dialog).getAllByRole('button', { name: /^Rename/ }).map(b => b.getAttribute('aria-label'));
    expect(names).toEqual(['Rename Alpha', 'Rename Zeta']);
  });
});
