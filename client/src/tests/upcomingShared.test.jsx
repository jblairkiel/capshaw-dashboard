// Upcoming Service → the pieces every tab shares: the status badge, a
// service's Copy link button, the Add a song dialog, the song picker and the
// tab bar.
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { StatusBadge, CopyLinkButton, AddSongDialog, SongPicker, Tabs } from '../components/upcoming/shared';
import { dayLabel, songLabel, serviceLink } from '../components/upcoming/api';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function stubFetch(answer) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn((url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    const value = typeof answer === 'function' ? answer(url) : answer;
    return Promise.resolve({ json: () => Promise.resolve(value) });
  }));
  return calls;
}

describe('the helpers', () => {
  test('dates, songs and links are written one way', () => {
    expect(dayLabel('')).toBe('');
    expect(dayLabel('2026-10-04', { month: 'short', day: 'numeric', timeZone: 'UTC' })).toMatch(/Oct\s+4/);
    expect(songLabel(null)).toBe('');
    expect(songLabel({ title: 'Abide With Me' })).toBe('Abide With Me');
    expect(songLabel({ title: 'Amazing Grace', hymnal: 'PFTL', number: '123' })).toBe('Amazing Grace · PFTL 123');
    expect(songLabel({ title: 'Amazing Grace', hymnal: '', number: '123' })).toBe('Amazing Grace · 123');
    expect(serviceLink('2026-10-04', 'Sunday AM', 'https://x.test')).toBe('https://x.test/?page=upcoming&tab=service&date=2026-10-04&service=Sunday+AM');
  });
});

describe('StatusBadge', () => {
  test('says where a service stands, not submitted when there is no plan', () => {
    const { rerender } = render(<StatusBadge />);
    expect(screen.getByText('Not submitted yet')).toHaveClass('bg-gray-100');
    rerender(<StatusBadge status="confirmed" />);
    expect(screen.getByText('Confirmed')).toHaveClass('bg-emerald-100');
    rerender(<StatusBadge status="submitted" />);
    expect(screen.getByText('Waiting to be confirmed')).toBeInTheDocument();
  });
});

describe('CopyLinkButton', () => {
  test('copies a link it is given, and goes back to "Copy link" after a moment', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    render(<CopyLinkButton date="2026-10-04" service="Sunday AM" url="https://example.test/plan/7" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy the link to Sunday AM, 2026-10-04' })); });
    expect(writeText).toHaveBeenCalledWith('https://example.test/plan/7');
    expect(screen.getByRole('button')).toHaveTextContent('Link copied');
    act(() => { vi.advanceTimersByTime(2600); });
    expect(screen.getByRole('button')).toHaveTextContent('Copy link');
  });

  test('with no clipboard at all, shows the link to copy by hand', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    render(<CopyLinkButton date="2026-10-04" service="Sunday AM" />);
    fireEvent.click(screen.getByRole('button'));
    const box = await screen.findByLabelText('Link to this service');
    expect(box).toHaveValue(`${window.location.origin}/?page=upcoming&tab=service&date=2026-10-04&service=Sunday+AM`);
    fireEvent.focus(box);
    expect(screen.getByRole('button')).toHaveTextContent('Copy link');
  });
});

describe('AddSongDialog', () => {
  test('sends the title, hymnal and number, and says whether the song was already there', async () => {
    const calls = stubFetch({ success: true, song: { id: 5, title: 'Abide With Me' }, existing: true });
    const onAdded = vi.fn();
    render(<AddSongDialog initialTitle="Abide With Me" onClose={vi.fn()} onAdded={onAdded} />);
    fireEvent.change(screen.getByLabelText(/Hymnal/), { target: { value: 'PFTL' } });
    fireEvent.change(screen.getByLabelText('Number'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add song' }));
    expect(screen.getByRole('button', { name: 'Adding…' })).toBeDisabled();
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ id: 5, title: 'Abide With Me' }, { existing: true }));
    expect(calls).toEqual([{ url: '/api/songs/library', method: 'POST', body: { title: 'Abide With Me', hymnal: 'PFTL', number: '40' } }]);
  });

  test('a song cannot be added with no title, and a refusal is shown', async () => {
    stubFetch({ success: false, error: 'Songs need a title' });
    render(<AddSongDialog onClose={vi.fn()} onAdded={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Add song' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add song' }));
    expect(await screen.findByText('Songs need a title')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add song' })).toBeEnabled();
  });

  test('closes with Escape, the ×, Cancel or a click outside — but not a click inside', () => {
    const onClose = vi.fn();
    const { container } = render(<AddSongDialog onClose={onClose} onAdded={vi.fn()} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.click(container.firstChild);
    expect(onClose).toHaveBeenCalledTimes(4);
  });
});

describe('SongPicker', () => {
  function Picker() {
    const [song, setSong] = useState(null);
    return <SongPicker value={song} onChange={setSong} label="Pick" />;
  }

  test('shows what was found with how often it is sung, and a chosen song can be changed', async () => {
    const calls = stubFetch({ success: true, results: [{ id: 1, title: 'Amazing Grace', hymnal: 'PFTL', number: '123', timesSung: 3 }, { id: 2, title: 'Grace Greater', hymnal: '', number: '', timesSung: 0 }] });
    render(<Picker />);
    fireEvent.change(screen.getByLabelText('Pick'), { target: { value: ' grace ' } });
    const first = await screen.findByRole('option', { name: /Amazing Grace/ });
    expect(first).toHaveTextContent('Amazing GracePFTL 123sung 3×');
    expect(screen.getByRole('option', { name: /Grace Greater/ })).not.toHaveTextContent('sung');
    expect(calls[0].url).toBe('/api/songs/search?q=grace');
    fireEvent.mouseDown(first);
    expect(screen.getByTitle('Amazing Grace · PFTL 123')).toHaveTextContent('Amazing GracePFTL 123');
    fireEvent.click(screen.getByRole('button', { name: 'change' }));
    expect(screen.getByLabelText('Pick')).toHaveValue('');
  });

  test('a failed search still offers to add the song, and clearing the box closes the list', async () => {
    stubFetch({ success: false });
    render(<Picker />);
    const box = screen.getByLabelText('Pick');
    fireEvent.change(box, { target: { value: 'Night With Ebon' } });
    expect(await screen.findByRole('button', { name: /Add “Night With Ebon” as a new song/ })).toBeInTheDocument();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    fireEvent.change(box, { target: { value: '   ' } });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  test('the list closes when the box loses focus and opens again on focus', async () => {
    stubFetch({ success: true, results: [{ id: 1, title: 'Amazing Grace' }] });
    render(<Picker />);
    const box = screen.getByLabelText('Pick');
    fireEvent.focus(box);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'grace' } });
    await screen.findByRole('listbox');
    fireEvent.blur(box);
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    fireEvent.focus(box);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  test('adding a new song from the list picks it; closing the dialog does not', async () => {
    stubFetch(url => (url.includes('/search') ? { success: true, results: [] } : { success: true, song: { id: 9, title: 'Night With Ebon Pinion' }, existing: false }));
    render(<Picker />);
    fireEvent.change(screen.getByLabelText('Pick'), { target: { value: 'Night With Ebon Pinion' } });
    fireEvent.mouseDown(await screen.findByRole('button', { name: /as a new song/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Pick'), { target: { value: 'Night With Ebon Pinion' } });
    fireEvent.mouseDown(await screen.findByRole('button', { name: /as a new song/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add song' }));
    expect(await screen.findByTitle('Night With Ebon Pinion')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('Tabs', () => {
  test('marks the open tab, shows counts above nothing, and reports a click', () => {
    const onChange = vi.fn();
    render(<Tabs tabs={[{ id: 'a', label: 'First', count: 0 }, { id: 'b', label: 'Second', count: 3 }]} active="a" onChange={onChange} />);
    expect(screen.getByRole('tab', { name: 'First' })).toHaveAttribute('aria-selected', 'true');
    // A count of nought is not shown.
    expect(screen.getByRole('tab', { name: 'First' }).querySelector('span')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Second3' })).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(screen.getByRole('tab', { name: 'Second3' }));
    expect(onChange).toHaveBeenCalledWith('b');
  });
});
