import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import axios from 'axios';
import WorshipRoster from '../components/WorshipRoster';

// WorshipRoster is no longer imported anywhere in the app (it was replaced by
// the service roster views), so these tests pin its behaviour in case it is
// brought back, without implying it is reachable today.

vi.mock('axios');

beforeEach(() => {
  axios.get.mockReset();
  axios.post.mockReset();
  axios.delete.mockReset();
});

const load = () => fireEvent.click(screen.getByRole('button', { name: /Load Roster from capshawchurch.org/ }));

describe('WorshipRoster', () => {
  test('starts with a prompt to load the roster', () => {
    render(<WorshipRoster />);
    expect(screen.getByText(/to fetch the upcoming/)).toBeInTheDocument();
  });

  test('shows sections, a table of entries and the raw text it got back', async () => {
    axios.get.mockResolvedValue({ data: { success: true, data: {
      sections: [{ heading: 'Sunday AM', content: [['Song leader', 'Ray Harris'], ['Prayer', 'Jo Harris']] }, { content: [] }],
      entries: [['Dec 14', 'Tom Nelson'], ['Dec 21', 'Ann Lee']],
      rawText: 'Whole page text',
    } } });
    render(<WorshipRoster />);
    load();

    expect(await screen.findByText('Sunday AM')).toBeInTheDocument();
    expect(axios.get).toHaveBeenCalledWith('/api/scraper/roster');
    expect(screen.getByText('Ray Harris')).toBeInTheDocument();
    expect(screen.getByText('Ann Lee')).toBeInTheDocument();
    expect(screen.getByText('Whole page text')).toBeInTheDocument();
    expect(screen.queryByText(/to fetch the upcoming/)).not.toBeInTheDocument();
  });

  test('shows the spinner and "Loading…" while the roster is on its way', async () => {
    let resolve;
    axios.get.mockReturnValue(new Promise(r => { resolve = r; }));
    render(<WorshipRoster />);
    load();
    expect(await screen.findByRole('button', { name: 'Loading…' })).toBeInTheDocument();
    resolve({ data: { success: true, data: { rawText: 'done' } } });
    expect(await screen.findByText('done')).toBeInTheDocument();
  });

  test('shows the server error, or a default one', async () => {
    axios.get.mockResolvedValueOnce({ data: { success: false, error: 'Site is down' } });
    render(<WorshipRoster />);
    load();
    expect(await screen.findByText('Site is down')).toBeInTheDocument();

    axios.get.mockResolvedValueOnce({ data: { success: false } });
    load();
    expect(await screen.findByText('Could not load roster')).toBeInTheDocument();
  });

  test('a failed request shows the error the server sent, or "Network error"', async () => {
    axios.get.mockRejectedValueOnce({ response: { data: { error: 'Bad gateway' } } });
    render(<WorshipRoster />);
    load();
    expect(await screen.findByText('Bad gateway')).toBeInTheDocument();

    axios.get.mockRejectedValueOnce(new Error('offline'));
    load();
    expect(await screen.findByText('Network error')).toBeInTheDocument();
  });

  describe('when the roster is behind the member login', () => {
    beforeEach(() => {
      axios.get.mockResolvedValue({ data: { success: true, data: { isLoginRequired: true } } });
    });

    async function openLogin() {
      render(<WorshipRoster />);
      load();
      await screen.findByText('Member Login Required');
      const [user] = screen.getAllByRole('textbox');
      fireEvent.change(user, { target: { value: 'ray@example.com' } });
      fireEvent.change(document.querySelector('input[type="password"]'), { target: { value: 'pw' } });
    }

    test('signs in with the entered details and shows the roster', async () => {
      axios.post.mockResolvedValue({ data: { success: true, entries: [['Dec 14', 'Ray Harris']] } });
      await openLogin();
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Load Roster' }));

      expect(await screen.findByText('Ray Harris')).toBeInTheDocument();
      expect(axios.post).toHaveBeenCalledWith('/api/scraper/roster/login', { username: 'ray@example.com', password: 'pw' });
      expect(screen.queryByText('Member Login Required')).not.toBeInTheDocument();
    });

    test('shows why a sign-in failed', async () => {
      axios.post.mockResolvedValueOnce({ data: { success: false, message: 'Wrong password' } });
      await openLogin();
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Load Roster' }));
      expect(await screen.findByText('Wrong password')).toBeInTheDocument();

      axios.post.mockResolvedValueOnce({ data: { success: false } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Load Roster' }));
      expect(await screen.findByText('Login failed')).toBeInTheDocument();

      axios.post.mockRejectedValueOnce({ response: { data: { error: 'Locked out' } } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Load Roster' }));
      expect(await screen.findByText('Locked out')).toBeInTheDocument();

      axios.post.mockRejectedValueOnce(new Error('offline'));
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Load Roster' }));
      expect(await screen.findByText('Login error')).toBeInTheDocument();
    });
  });

  test('Clear Cache empties the cache and asks to load again', async () => {
    axios.get.mockResolvedValue({ data: { success: true, data: { rawText: 'Old roster' } } });
    axios.delete.mockResolvedValue({ data: { success: true } });
    render(<WorshipRoster />);
    load();
    await screen.findByText('Old roster');

    fireEvent.click(screen.getByRole('button', { name: 'Clear Cache' }));
    expect(await screen.findByText('Cache cleared — click Load again.')).toBeInTheDocument();
    expect(axios.delete).toHaveBeenCalledWith('/api/scraper/cache');
    await waitFor(() => expect(screen.queryByText('Old roster')).not.toBeInTheDocument());
  });
});
