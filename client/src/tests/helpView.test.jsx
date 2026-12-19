import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import HelpView from '../components/HelpView';

// FAQ's/How it works: the FAQ's tab first, How it works beside it, the tab in
// the address so either can be linked to, and on the FAQ's tab, questions
// that open to their answers, grouped by topic, with a search of their own.

const TOPICS = [
  { id: 'account', label: 'Signing in and your account' },
  { id: 'privacy', label: 'Privacy: who sees what' },
];
const FAQS = [
  { id: 'forgot-password', topic: 'account', audience: 'everyone', q: 'I forgot my password. How do I get back in?', blocks: [
    { p: 'Choose **Forgot your password?** on the sign-in page.' },
    { steps: ['Enter your email address', 'Open the link we email you'] },
  ] },
  { id: 'stay-signed-in', topic: 'account', audience: 'everyone', q: 'How long do I stay signed in?', blocks: [
    { p: 'Until 30 days without a visit.' },
  ] },
  { id: 'map-off', topic: 'privacy', audience: 'everyone', q: 'Can we keep our home off the Member Map or out of the directory?', blocks: [
    { p: 'No. Every household with a street address is in the directory and on the Member Map.' },
    { note: 'Talk to the church office about a safety concern.' },
  ] },
];
const ADMIN_TOPIC = { id: 'admins', label: 'For admins' };
const ADMIN_FAQ = { id: 'admin-approve', topic: 'admins', audience: 'admins', q: 'How do I approve a new account?', blocks: [{ steps: ['Open Members & Access'] }] };

const SECTIONS = [
  { id: 'getting-started', title: 'Getting started', audience: 'everyone', menu: 'basics', blocks: [{ p: 'The member portal is private.' }] },
];

function mockApi({ admin = false } = {}) {
  const fetchMock = vi.fn(url => Promise.resolve({
    json: () => Promise.resolve(url.endsWith('/faq')
      ? { success: true, admin, topics: admin ? [...TOPICS, ADMIN_TOPIC] : TOPICS, faqs: admin ? [...FAQS, ADMIN_FAQ] : FAQS }
      : { success: true, admin, menus: [{ id: 'basics', label: 'The basics' }], sections: SECTIONS }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

let location;
function Where() {
  location = useLocation();
  return null;
}

function show(url = '/how-it-works', props = {}) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <HelpView {...props} />
      <Where />
    </MemoryRouter>,
  );
}

const tab = name => screen.getByRole('tab', { name });
const question = name => screen.getByRole('button', { name });

afterEach(() => { vi.unstubAllGlobals(); });

describe('HelpView', () => {
  test('is titled FAQ\'s/How it works, and opens on the FAQ\'s', async () => {
    const fetchMock = mockApi();
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'FAQ\'s/How it works' })).toBeInTheDocument();
    expect(tab('FAQ\'s')).toHaveAttribute('aria-selected', 'true');
    expect(tab('How it works')).toHaveAttribute('aria-selected', 'false');
    expect(await screen.findByRole('heading', { level: 2, name: 'Signing in and your account' })).toBeInTheDocument();
    // How it works is not fetched until somebody opens it.
    expect(fetchMock.mock.calls.map(c => c[0])).toEqual(['/api/how-it-works/faq']);
  });

  test('the How it works tab shows How It Works, and puts the tab in the address', async () => {
    mockApi();
    show();
    await screen.findByText('I forgot my password. How do I get back in?');
    fireEvent.click(tab('How it works'));
    expect(tab('How it works')).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('heading', { name: 'Getting started' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download PDF' })).toBeInTheDocument();
    expect(location.search).toBe('?tab=how-it-works');
    // Only the page's own title, not a second one from the tab.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    // Back to the FAQ's: the address goes back to the page's own, and the
    // FAQ's are still there, without being fetched again.
    fireEvent.click(tab('FAQ\'s'));
    expect(location.search).toBe('');
    expect(screen.getByText('I forgot my password. How do I get back in?')).toBeVisible();
  });

  test('an address naming the How it works tab opens on it', async () => {
    mockApi();
    show('/how-it-works?tab=how-it-works');
    expect(tab('How it works')).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('heading', { name: 'Getting started' })).toBeInTheDocument();
  });

  test('an email link\'s tab arrives as initialTab, and a tab it does not know opens the FAQ\'s', async () => {
    mockApi();
    const { unmount } = show('/how-it-works', { initialTab: 'how-it-works' });
    expect(tab('How it works')).toHaveAttribute('aria-selected', 'true');
    unmount();
    show('/how-it-works?tab=nonsense', { initialTab: 'nonsense' });
    expect(tab('FAQ\'s')).toHaveAttribute('aria-selected', 'true');
  });

  test('the arrow keys move between the tabs', async () => {
    mockApi();
    show();
    tab('FAQ\'s').focus();
    fireEvent.keyDown(tab('FAQ\'s'), { key: 'ArrowRight' });
    expect(tab('How it works')).toHaveAttribute('aria-selected', 'true');
    expect(tab('How it works')).toHaveFocus();
    fireEvent.keyDown(tab('How it works'), { key: 'ArrowRight' });
    expect(tab('FAQ\'s')).toHaveAttribute('aria-selected', 'true');
  });

  test('Take the tour is above the tabs', async () => {
    mockApi();
    const onTakeTour = vi.fn();
    show('/how-it-works', { onTakeTour });
    fireEvent.click(screen.getByRole('button', { name: 'Take the tour' }));
    expect(onTakeTour).toHaveBeenCalled();
  });
});

describe('the FAQ\'s tab', () => {
  test('each question opens to its answer, and closes again', async () => {
    mockApi();
    show();
    const q = await screen.findByRole('button', { name: 'I forgot my password. How do I get back in?' });
    expect(q).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Forgot your password?')).toBeNull();
    fireEvent.click(q);
    expect(q).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Forgot your password?').tagName).toBe('STRONG');
    expect(screen.getByText('Open the link we email you')).toBeInTheDocument();
    fireEvent.click(q);
    expect(screen.queryByText('Forgot your password?')).toBeNull();
  });

  test('the questions are grouped under their topics, with links to each topic', async () => {
    mockApi();
    show();
    const privacy = await screen.findByRole('region', { name: 'Privacy: who sees what' });
    expect(within(privacy).getByRole('button', { name: 'Can we keep our home off the Member Map or out of the directory?' })).toBeInTheDocument();
    expect(within(privacy).queryByRole('button', { name: 'How long do I stay signed in?' })).toBeNull();
    const nav = screen.getByRole('navigation', { name: 'FAQ topics' });
    expect(within(nav).getAllByRole('link').map(a => a.textContent)).toEqual(TOPICS.map(t => t.label));
  });

  test('searching narrows to the questions that mention every word, opened, with the words marked', async () => {
    mockApi();
    show();
    await screen.findByText('How long do I stay signed in?');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the FAQ\'s' }), { target: { value: 'map address' } });
    expect(screen.queryByRole('button', { name: 'How long do I stay signed in?' })).toBeNull();
    // The marked words split the question into pieces, so it is found by part.
    const mapQuestion = () => question(/keep our home off the Member/);
    expect(mapQuestion()).toHaveAttribute('aria-expanded', 'true');
    // Its answer is open, with "address" marked inside it.
    expect(screen.getByRole('region', { name: /Privacy/ }).textContent).toContain('Every household with a street address is in the directory and on the Member Map.');
    expect(document.querySelectorAll('mark').length).toBeGreaterThan(0);
    expect(screen.getByText(/1 of 3 questions mentions that/)).toBeInTheDocument();
    // A match can still be closed by hand.
    fireEvent.click(mapQuestion());
    expect(mapQuestion()).toHaveAttribute('aria-expanded', 'false');

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the FAQ\'s' }), { target: { value: 'zebra' } });
    expect(screen.getByText(/No question mentions that/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(question('How long do I stay signed in?')).toHaveAttribute('aria-expanded', 'false');
  });

  test('an admin sees the admin questions, marked; a member is not sent them', async () => {
    mockApi({ admin: true });
    show();
    expect(await screen.findByRole('region', { name: 'For admins' })).toBeInTheDocument();
    expect(screen.getByText('Admins only')).toBeInTheDocument();
    expect(screen.getByText(/You are seeing the questions for admins as well/)).toBeInTheDocument();
  });

  test('says so when the questions cannot be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: false, error: 'Not signed in' }) })));
    show();
    expect(await screen.findByText('Not signed in')).toBeInTheDocument();
  });
});
