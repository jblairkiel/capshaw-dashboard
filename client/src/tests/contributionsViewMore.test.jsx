import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

// The export is handed to the browser as a file; here we only want to know
// what would have been written, so the download itself is replaced.
vi.mock('../lib/csv', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, downloadCsv: vi.fn(() => true) };
});

import ContributionsView from '../components/ContributionsView';
import { downloadCsv } from '../lib/csv';

const NOW = new Date('2026-06-15T12:00:00');

const RECORDS = [
  { id: 1, date: '2026-06-07', amount: 4200 },
  { id: 2, date: '2026-01-04', amount: 5000 },
  { id: 3, date: '2025-06-08', amount: 3800 },
];

const COUNTER = { id: 2, role: 'approved', areas: ['contributions'] };
const MEMBER  = { id: 3, role: 'approved', areas: [] };

const PREVIEW = {
  success: true, dryRun: true, found: 3, added: 0, alreadyOnFile: 0,
  first: '2026-01-04', last: '2026-01-18', total: 1500, statedTotal: null,
  amountColumn: 'Income', warnings: [],
};

const ok = body => Promise.resolve({ json: () => Promise.resolve(body) });

// `write` answers every POST/PATCH/DELETE to the records API; `importSave`
// answers the second (real) import call.
function mockApi({ records = RECORDS, preview = PREVIEW, importSave, write } = {}) {
  const fetchMock = vi.fn((url, options) => {
    if (String(url) === '/api/contributions/import') {
      const body = JSON.parse(options.body);
      if (body.dryRun) return ok(preview);
      return ok(importSave || { ...preview, dryRun: false, added: preview.found - preview.alreadyOnFile });
    }
    if (options?.method) return ok(write || { success: true, row: {} });
    return ok({ success: true, rows: records });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function pickFile(text = 'csv', name = 'giving.csv') {
  fireEvent.change(screen.getByLabelText(/import csv/i), {
    target: { files: [new File([text], name, { type: 'text/csv' })] },
  });
}

const writes = fetchMock => fetchMock.mock.calls.filter(([, o]) => o?.method);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(downloadCsv).mockClear();
  vi.useRealTimers();
});

describe('ContributionsView — reading the records', () => {
  test('weeks written the old way (M/D/YY or M/D/YYYY) count toward the totals; unreadable dates are left out', async () => {
    mockApi({ records: [
      { id: 1, date: '6/7/26', amount: 1000 },
      { id: 2, date: '1/4/2026', amount: 2000 },
      { id: 3, date: 'sometime', amount: 99999 },
    ] });
    render(<ContributionsView user={MEMBER} />);

    expect(await screen.findByText('$3,000')).toBeInTheDocument();      // 2026 so far
    expect(screen.getByText('$1,000')).toBeInTheDocument();             // June
    expect(screen.getByText('$1,500')).toBeInTheDocument();             // average of two weeks
    expect(screen.getByText('—')).toBeInTheDocument();                  // nothing last year to compare
    expect(screen.getByText('6/7/26')).toBeInTheDocument();
    expect(screen.getByText('1/4/2026')).toBeInTheDocument();
    expect(screen.queryByText('sometime')).not.toBeInTheDocument();
  });

  test('a year below last year shows the fall', async () => {
    mockApi({ records: [
      { id: 1, date: '2026-03-01', amount: 500 },
      { id: 2, date: '2025-02-01', amount: 1000 },
    ] });
    render(<ContributionsView user={MEMBER} />);
    expect(await screen.findByText('-50.0%')).toBeInTheDocument();
  });

  test('a failed load still leaves the page usable, showing the empty state', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    render(<ContributionsView user={COUNTER} />);
    expect(await screen.findByText(/No contributions recorded yet — record this week, or import a CSV\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /export csv/i })).toBeDisabled();
  });

  test('a refused load is treated the same way', async () => {
    vi.stubGlobal('fetch', vi.fn(() => ok({ success: false })));
    render(<ContributionsView user={MEMBER} />);
    expect(await screen.findByText('No contributions recorded yet.')).toBeInTheDocument();
  });

  test('hovering a month shows its total and full name, and leaving hides it', async () => {
    mockApi();
    const { container } = render(<ContributionsView user={MEMBER} />);
    await screen.findByText('Weekly entries');

    const bars = container.querySelectorAll('svg[aria-label="Monthly contribution totals"] g');
    expect(bars).toHaveLength(12);
    expect(within(bars[11]).getByText('Jun')).toBeInTheDocument();
    expect(within(bars[0]).getByText('Jul')).toBeInTheDocument();

    fireEvent.mouseEnter(bars[11]);
    expect(screen.getByText('June 2026')).toBeInTheDocument();

    // Leaving some other bar does not clear the one being looked at.
    fireEvent.mouseLeave(bars[3]);
    expect(screen.getByText('June 2026')).toBeInTheDocument();

    fireEvent.mouseEnter(bars[6]);
    expect(screen.getByText('January 2026')).toBeInTheDocument();
    expect(screen.queryByText('June 2026')).not.toBeInTheDocument();

    fireEvent.mouseLeave(bars[6]);
    expect(screen.queryByText('January 2026')).not.toBeInTheDocument();
  });

  test('Export CSV writes every readable week, newest first', async () => {
    mockApi();
    render(<ContributionsView user={MEMBER} />);
    fireEvent.click(await screen.findByRole('button', { name: /export csv/i }));

    expect(downloadCsv).toHaveBeenCalledTimes(1);
    const [filename, csv] = vi.mocked(downloadCsv).mock.calls[0];
    expect(filename).toBe('contributions.csv');
    expect(csv.split('\r\n')).toEqual([
      '"Date","Amount"',
      '"2026-06-07","4200"',
      '"2026-01-04","5000"',
      '"2025-06-08","3800"',
    ]);
  });

  test('a week with no id (not yet saved) offers no Edit button', async () => {
    mockApi({ records: [{ date: '2026-06-07', amount: 10 }, { id: 9, date: '2026-05-03', amount: 20 }] });
    render(<ContributionsView user={COUNTER} />);
    await screen.findByText('Weekly entries');
    expect(screen.queryByRole('button', { name: 'Edit the week of 2026-06-07' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit the week of 2026-05-03' })).toBeInTheDocument();
  });
});

describe('ContributionsView — recording and correcting a week', () => {
  test('saving without a date or an amount says what is missing and sends nothing', async () => {
    const fetchMock = mockApi();
    render(<ContributionsView user={COUNTER} />);
    fireEvent.click(await screen.findByRole('button', { name: /record this week/i }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Record a week’s contribution')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    const form = dialog.querySelector('form');

    fireEvent.submit(form);
    expect(await within(dialog).findByText('A date is needed')).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/week of/i), { target: { value: '2026-06-14' } });
    fireEvent.submit(form);
    expect(await within(dialog).findByText('An amount is needed')).toBeInTheDocument();

    expect(writes(fetchMock)).toHaveLength(0);
  });

  test('a refused save keeps the form open and shows the reason', async () => {
    mockApi({ write: { success: false, error: 'That week is already on file' } });
    render(<ContributionsView user={COUNTER} />);
    fireEvent.click(await screen.findByRole('button', { name: /record this week/i }));

    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/week of/i), { target: { value: '2026-06-07' } });
    fireEvent.change(within(dialog).getByLabelText(/total contribution/i), { target: { value: '12.5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByText('That week is already on file')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save' })).not.toBeDisabled();
  });

  test('a save that answers with no JSON says something went wrong', async () => {
    vi.stubGlobal('fetch', vi.fn((url, o) => (o?.method
      ? Promise.resolve({ json: () => Promise.reject(new Error('not json')) })
      : ok({ success: true, rows: RECORDS }))));
    render(<ContributionsView user={COUNTER} />);
    fireEvent.click(await screen.findByRole('button', { name: /record this week/i }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/week of/i), { target: { value: '2026-06-14' } });
    fireEvent.change(within(dialog).getByLabelText(/total contribution/i), { target: { value: '100' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Something went wrong')).toBeInTheDocument();
  });

  test('Edit opens the week filled in, and saving corrects it with a PATCH, then reloads', async () => {
    const fetchMock = mockApi();
    render(<ContributionsView user={COUNTER} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the week of 2026-01-04' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Correct this record')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/week of/i)).toHaveValue('2026-01-04');
    expect(within(dialog).getByLabelText(/total contribution/i)).toHaveValue(5000);

    fireEvent.change(within(dialog).getByLabelText(/total contribution/i), { target: { value: '5100.25' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const patch = fetchMock.mock.calls.find(([, o]) => o?.method === 'PATCH');
    expect(patch[0]).toBe('/api/records/contributions/2');
    expect(JSON.parse(patch[1].body)).toEqual({ date: '2026-01-04', amount: 5100.25 });
    // The list is fetched again after saving.
    expect(fetchMock.mock.calls.filter(([, o]) => !o?.method)).toHaveLength(2);
  });

  test('Cancel closes the form without saving', async () => {
    const fetchMock = mockApi();
    render(<ContributionsView user={COUNTER} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the week of 2026-06-07' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(writes(fetchMock)).toHaveLength(0);
  });

  test('Delete asks first; saying no keeps the record', async () => {
    const fetchMock = mockApi();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ContributionsView user={COUNTER} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the week of 2026-06-07' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));

    expect(confirm).toHaveBeenCalledWith('Delete this contribution record?');
    expect(writes(fetchMock)).toHaveLength(0);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  test('Delete, once confirmed, removes the record and closes the form', async () => {
    const fetchMock = mockApi();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ContributionsView user={COUNTER} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the week of 2026-06-07' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const del = fetchMock.mock.calls.find(([, o]) => o?.method === 'DELETE');
    expect(del[0]).toBe('/api/records/contributions/1');
  });

  test('a refused delete keeps the form open and says why', async () => {
    mockApi({ write: { success: false, error: 'Not allowed' } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ContributionsView user={COUNTER} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the week of 2026-06-07' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    expect(await within(dialog).findByText('Not allowed')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Delete' })).not.toBeDisabled();
  });
});

describe('ContributionsView — importing a CSV', () => {
  test('a single week already on file, warnings, and a total with nothing to check it against', async () => {
    mockApi({ preview: {
      ...PREVIEW, found: 2, alreadyOnFile: 1,
      warnings: ['Row 4 had no amount and was skipped.', 'Row 9 was a heading.'],
    } });
    render(<ContributionsView user={COUNTER} />);
    await screen.findByText('Weekly entries');
    pickFile();

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('giving.csv')).toBeInTheDocument();
    expect(within(dialog).getByText('1 of these weeks is already on file and will be left as it is.')).toBeInTheDocument();
    expect(within(dialog).getByText('Row 4 had no amount and was skipped.')).toBeInTheDocument();
    expect(within(dialog).getByText('Row 9 was a heading.')).toBeInTheDocument();
    expect(within(dialog).getByText(/the .Income. column/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/matches the file/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Import 1 week' })).toBeInTheDocument();
  });

  test('a stated total that differs is not called a match', async () => {
    mockApi({ preview: { ...PREVIEW, statedTotal: 1499 } });
    render(<ContributionsView user={COUNTER} />);
    await screen.findByText('Weekly entries');
    pickFile();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText(/matches the file/)).not.toBeInTheDocument();
  });

  test('a file with nothing new cannot be imported', async () => {
    mockApi({ preview: { ...PREVIEW, found: 2, alreadyOnFile: 2 } });
    render(<ContributionsView user={COUNTER} />);
    await screen.findByText('Weekly entries');
    pickFile();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Nothing new to import' })).toBeDisabled();
  });

  test('Cancel closes the import without saving anything', async () => {
    const fetchMock = mockApi();
    render(<ContributionsView user={COUNTER} />);
    await screen.findByText('Weekly entries');
    pickFile();
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const saves = fetchMock.mock.calls.filter(([url, o]) => url === '/api/contributions/import' && !JSON.parse(o.body).dryRun);
    expect(saves).toHaveLength(0);
  });

  test('a refused import keeps the dialog open with the reason', async () => {
    mockApi({ importSave: { success: false, error: 'The file changed since it was read.' } });
    render(<ContributionsView user={COUNTER} />);
    await screen.findByText('Weekly entries');
    pickFile();
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 3 weeks' }));

    expect(await within(dialog).findByText('The file changed since it was read.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Import 3 weeks' })).not.toBeDisabled();
  });

  test('importing one week, with one already on file, reports both in the singular', async () => {
    mockApi({
      preview: { ...PREVIEW, found: 2, alreadyOnFile: 1 },
      importSave: { success: true, added: 1, alreadyOnFile: 1 },
    });
    render(<ContributionsView user={COUNTER} />);
    await screen.findByText('Weekly entries');
    pickFile();
    fireEvent.click(await screen.findByRole('button', { name: 'Import 1 week' }));

    expect(await screen.findByText(/Imported 1 week of contributions — 1 already on file was left as it was\./)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('importing with nothing already on file adds no note about it', async () => {
    mockApi({ importSave: { success: true, added: 3, alreadyOnFile: 0 } });
    render(<ContributionsView user={COUNTER} />);
    await screen.findByText('Weekly entries');
    pickFile();
    fireEvent.click(await screen.findByRole('button', { name: 'Import 3 weeks' }));

    const note = await screen.findByText(/Imported 3 weeks of contributions/);
    expect(note.textContent).not.toMatch(/already on file/);
  });

  test('choosing no file does nothing', async () => {
    const fetchMock = mockApi();
    render(<ContributionsView user={COUNTER} />);
    await screen.findByText('Weekly entries');
    fireEvent.change(screen.getByLabelText(/import csv/i), { target: { files: [] } });
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/contributions/import')).toHaveLength(0);
    expect(screen.getByText('Import CSV')).toBeInTheDocument();
  });
});
