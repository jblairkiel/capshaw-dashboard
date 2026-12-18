// Reports & Record Keeping, more of the page: the Record Keeping tab, a
// report that cannot be read, the week after and weeks across two months,
// the year so far of the analytical report, and the admin's Send now,
// switching a report off, and what a refused save says.
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import ReportsPage from '../components/reports/ReportsPage';
import REPORT from './fixtures/weeklyReport.json';

vi.mock('../components/RecordKeepingView', () => ({ default: () => <div>Record Keeping check goes here</div> }));

const SETTINGS = [
  { kind: 'summary', title: 'Weekly Summary', weekday: 0, time: '00:00', enabled: true, lastSent: '2026-11-15 21:00:00' },
  { kind: 'analytical', title: 'Weekly Analytical Report', weekday: 1, time: '09:05', enabled: false, lastSent: null },
];
const TITLES = { summary: 'Weekly Summary', analytical: 'Weekly Analytical Report' };
const isoToday = () => new Date().toISOString().slice(0, 10);

function mockApi({ reports = ['summary', 'analytical'], admin = false, meta, report = () => ({ success: true, report: REPORT }), put, send } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn((url, options = {}) => {
    const method = options.method || 'GET';
    calls.push({ url, method, body: options.body ? JSON.parse(options.body) : null });
    let body;
    if (url === '/api/reports') body = meta || { success: true, reports: reports.map(kind => ({ kind, title: TITLES[kind] })), canManage: admin, settings: admin ? SETTINGS : undefined };
    else if (url.startsWith('/api/reports/settings/')) body = put ? put(JSON.parse(options.body)) : { success: true, setting: SETTINGS[0] };
    else if (url.endsWith('/send')) body = send ? send(url) : { success: true, sent: 3 };
    else body = report(url);
    return Promise.resolve({ json: () => Promise.resolve(body) });
  }));
  return calls;
}

beforeEach(() => { vi.spyOn(window, 'confirm').mockReturnValue(true); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the tabs', () => {
  test('whoever keeps records sees the Record Keeping check first', async () => {
    mockApi({ reports: ['summary'] });
    render(<ReportsPage user={{ id: 5, role: 'approved', areas: ['records'] }} />);
    expect(await screen.findByRole('tab', { name: 'Record Keeping' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Record Keeping check goes here')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Weekly Summary' }));
    expect(await screen.findByText('November 8–14, 2026')).toBeInTheDocument();
  });

  test('says it is loading, and shows no tabs when the reports cannot be listed', async () => {
    const calls = mockApi({ meta: { success: false } });
    render(<ReportsPage user={{ id: 5, role: 'approved', areas: [] }} />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(calls).toHaveLength(1);
  });

  test('a tab asked for that the member does not have falls back to the first', async () => {
    mockApi({ reports: ['summary', 'analytical'] });
    render(<ReportsPage user={{ id: 5, role: 'approved', areas: ['summary-report'] }} initialTab="settings" />);
    expect(await screen.findByRole('tab', { name: 'Weekly Summary' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('one report', () => {
  test('says it is loading, then shows the error if it cannot be read', async () => {
    mockApi({ report: () => ({ success: false, error: 'This report is for the elders' }) });
    render(<ReportsPage user={{ id: 1, role: 'admin' }} initialTab="analytical" />);
    expect(await screen.findByText('Loading the report…')).toBeInTheDocument();
    expect(await screen.findByText('This report is for the elders')).toBeInTheDocument();
  });

  test('a report that answers with nothing useful gives a plain error', async () => {
    vi.stubGlobal('fetch', vi.fn(url => Promise.resolve({
      json: () => (url === '/api/reports' ? Promise.resolve({ success: true, reports: [{ kind: 'summary', title: 'Weekly Summary' }] }) : Promise.reject(new Error('html'))),
    })));
    render(<ReportsPage user={{ id: 1, role: 'admin' }} initialTab="summary" />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  test('an older week can go forward a week', async () => {
    const calls = mockApi();
    render(<ReportsPage user={{ id: 1, role: 'admin' }} initialTab="summary" />);
    await screen.findByText('November 8–14, 2026');
    fireEvent.click(screen.getByRole('button', { name: 'The week after' }));
    await waitFor(() => expect(calls.some(c => c.url === '/api/reports/summary?week=2026-11-15')).toBe(true));
  });

  test('the week just ended cannot go forward, and a week across two months names both', async () => {
    const report = { ...REPORT, week: { ...REPORT.week, start: isoToday(), end: isoToday() } };
    mockApi({ report: url => ({ success: true, report: url.includes('week=') ? { ...REPORT, week: { ...REPORT.week, start: '2026-11-29', end: '2026-12-05' } } : report }) });
    render(<ReportsPage user={{ id: 1, role: 'admin' }} initialTab="analytical" />);
    await screen.findByRole('link', { name: 'Download PDF' });
    expect(screen.getByRole('button', { name: 'The week after' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Show the week holding this date'), { target: { value: '2026-12-01' } });
    expect(await screen.findByText('Nov 29 – Dec 5, 2026')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download PDF' })).toHaveAttribute('href', '/api/reports/analytical/pdf?week=2026-11-29');
  });

  test('the analytical report has the year so far too', async () => {
    mockApi();
    render(<ReportsPage user={{ id: 1, role: 'admin' }} initialTab="analytical" />);
    const periods = await screen.findByRole('tablist', { name: 'Weekly Analytical Report: which period' });
    expect(within(periods).getByRole('tab', { name: 'This week' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(within(periods).getByRole('tab', { name: '2026 so far' }));
    expect(screen.getByText('Attendance by service')).toBeInTheDocument();
    expect(screen.getByText('The year on the portal')).toBeInTheDocument();
  });
});

describe('Settings', () => {
  const card = async title => (await screen.findByRole('heading', { name: title })).closest('section');

  test('each report says when it is sent and when it last went, or that it is not being sent', async () => {
    mockApi({ admin: true });
    render(<ReportsPage user={{ id: 1, role: 'admin' }} initialTab="settings" />);
    const summary = await card('Weekly Summary');
    expect(summary).toHaveTextContent('Sent every Sunday at 12:00 AM church time, covering the week that ended the Saturday before.');
    expect(summary).toHaveTextContent('Last sent');
    expect(summary).toHaveTextContent('Weekly Summary Report area');
    const analytical = await card('Weekly Analytical Report');
    expect(analytical).toHaveTextContent('Not being sent. It can still be seen and downloaded here.');
    expect(analytical).toHaveTextContent('Weekly Analytical Report area');
    expect(within(analytical).getByLabelText('Day')).toBeDisabled();
    expect(within(analytical).getByLabelText('Time')).toBeDisabled();
    fireEvent.click(within(analytical).getByLabelText('Send each week'));
    expect(analytical).toHaveTextContent('Sent every Monday at 9:05 AM church time');
    expect(within(analytical).getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('switching a report off saves it as off and shows it saved', async () => {
    const put = vi.fn(body => ({ success: true, setting: { ...SETTINGS[0], ...body } }));
    mockApi({ admin: true, put });
    render(<ReportsPage user={{ id: 1, role: 'admin' }} initialTab="settings" />);
    const summary = await card('Weekly Summary');
    expect(within(summary).getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(within(summary).getByLabelText('Send each week'));
    fireEvent.click(within(summary).getByRole('button', { name: 'Save' }));
    expect(await within(summary).findByRole('status')).toHaveTextContent('Saved.');
    expect(put).toHaveBeenCalledWith({ weekday: 0, time: '00:00', enabled: false });
    expect(summary).toHaveTextContent('Not being sent.');
    expect(within(summary).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  test('a save the server refuses says why', async () => {
    mockApi({ admin: true, put: () => ({ success: false, error: 'Times are every quarter hour' }) });
    render(<ReportsPage user={{ id: 1, role: 'admin' }} initialTab="settings" />);
    const summary = await card('Weekly Summary');
    fireEvent.change(within(summary).getByLabelText('Time'), { target: { value: '15:07' } });
    fireEvent.click(within(summary).getByRole('button', { name: 'Save' }));
    expect(await within(summary).findByRole('status')).toHaveTextContent('Times are every quarter hour');
  });

  test('Send now asks first, then says how many it went to', async () => {
    const calls = mockApi({ admin: true, send: url => ({ success: true, sent: url.includes('summary') ? 1 : 4 }) });
    render(<ReportsPage user={{ id: 1, role: 'admin' }} initialTab="settings" />);
    const summary = await card('Weekly Summary');
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(within(summary).getByRole('button', { name: 'Send now' }));
    expect(window.confirm).toHaveBeenCalledWith('Send the Weekly Summary for the week just ended to everybody who receives it, now?');
    expect(calls.some(c => c.url.endsWith('/send'))).toBe(false);
    fireEvent.click(within(summary).getByRole('button', { name: 'Send now' }));
    expect(await within(summary).findByRole('status')).toHaveTextContent('Sent to 1 person.');
    const analytical = await card('Weekly Analytical Report');
    fireEvent.click(within(analytical).getByRole('button', { name: 'Send now' }));
    expect(await within(analytical).findByRole('status')).toHaveTextContent('Sent to 4 people.');
    expect(calls.filter(c => c.url.endsWith('/send')).map(c => [c.url, c.method])).toEqual([
      ['/api/reports/summary/send', 'POST'], ['/api/reports/analytical/send', 'POST'],
    ]);
  });

  test('a send that fails says why', async () => {
    mockApi({ admin: true, send: () => ({ success: false, error: 'Mail is not set up' }) });
    render(<ReportsPage user={{ id: 1, role: 'admin' }} initialTab="settings" />);
    const summary = await card('Weekly Summary');
    fireEvent.click(within(summary).getByRole('button', { name: 'Send now' }));
    expect(await within(summary).findByRole('status')).toHaveTextContent('Mail is not set up');
  });
});
