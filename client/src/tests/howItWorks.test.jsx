import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import HowItWorksView from '../components/HowItWorksView';

// The words come from the server, which decides who gets the admin sections
// and puts them in the outline's order; the page's job is to lay out whatever
// it is sent as that outline — the basics, then each header menu — with
// contents that jump to each section, a search bar that narrows the page to
// what mentions the words typed, and a download for the PDF.

const CHART = {
  title: 'A service, start to finish', start: 'a',
  nodes: [{ id: 'a', kind: 'step', label: 'The song leader submits it' }, { id: 'b', kind: 'outcome', tone: 'good', label: 'Its songs are recorded' }],
  edges: [{ from: 'a', to: 'b' }],
};

const EVERYONE = [
  { id: 'getting-started', title: 'Getting started', audience: 'everyone', menu: 'basics', blocks: [
    { p: 'Sign in with **Google** or an email address.' },
    { list: ['**My Church → My Inbox** — anything waiting on you'] },
  ] },
  { id: 'upcoming-service', title: 'Upcoming Service', audience: 'everyone', menu: 'worship', blocks: [
    { chart: CHART },
    { table: { head: ['Tab', 'What it is'], rows: [['Song Requests', 'Ask for a song']] } },
    { note: 'Nobody\'s individual giving is recorded.' },
  ] },
  { id: 'guests', title: 'Guests and following up', audience: 'everyone', menu: 'congregation', blocks: [
    { workflow: 'visitor-follow-up', intro: 'The **Follow up** button asks somebody.', chart: { ...CHART, title: 'Guest Follow-Up' } },
  ] },
];
const ADMINS = [
  { id: 'admin-accounts', title: 'Accounts and access', audience: 'admins', menu: 'admin', blocks: [{ steps: ['Open the waiting account', 'Approve it'] }] },
];

const MENUS = [
  { id: 'basics', label: 'The basics' },
  { id: 'worship', label: 'Worship' },
  { id: 'congregation', label: 'Our Church Family' },
];
const ADMIN_MENU = { id: 'admin', label: 'Admin' };

function mockDocs({ admin = false, menus = true } = {}) {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({
    json: () => Promise.resolve({
      success: true, admin,
      ...(menus ? { menus: admin ? [...MENUS, ADMIN_MENU] : MENUS } : {}),
      sections: admin ? [...EVERYONE, ...ADMINS] : EVERYONE,
    }),
  })));
}

const search = () => screen.getByRole('searchbox', { name: 'Search How It Works' });
const sectionTitles = () => screen.queryAllByRole('region').map(r => r.getAttribute('aria-labelledby'));

afterEach(() => { vi.unstubAllGlobals(); });

describe('HowItWorksView', () => {
  test('lays out every kind of block it is sent', async () => {
    mockDocs();
    render(<HowItWorksView />);
    expect(await screen.findByRole('heading', { name: 'Getting started' })).toBeInTheDocument();
    expect(screen.getByText('Google').tagName).toBe('STRONG');
    expect(screen.getByText('My Church → My Inbox')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Flowchart for A service, start to finish' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Flowchart for Guest Follow-Up' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'What it is' })).toBeInTheDocument();
    expect(screen.getByText('Nobody\'s individual giving is recorded.')).toBeInTheDocument();
    // Nothing on this page is in progress, so no "where it is now" key.
    expect(screen.queryByText('Where it is now')).toBeNull();
  });

  test('the contents are an outline: the basics, then each menu, numbered', async () => {
    mockDocs();
    render(<HowItWorksView />);
    const contents = await screen.findByRole('navigation', { name: 'Contents' });
    const parts = within(contents).getAllByRole('listitem').filter(li => li.parentElement.parentElement === contents);
    expect(parts.map(li => li.querySelector('p').textContent)).toEqual(['1The basics', '2Worship', '3Our Church Family']);
    expect(within(parts[1]).getByRole('link').textContent).toBe('Upcoming Service');
    expect(within(parts[1]).getByText('2.1')).toBeInTheDocument();
    // The page itself has a heading for each menu, above its sections.
    expect(screen.getByRole('heading', { level: 2, name: 'Worship' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Upcoming Service' })).toBeInTheDocument();
  });

  test('an older server that sends no menus still gets every section', async () => {
    mockDocs({ menus: false });
    render(<HowItWorksView />);
    const contents = await screen.findByRole('navigation', { name: 'Contents' });
    expect(within(contents).getAllByRole('link')).toHaveLength(3);
  });

  test('the contents list every section and jump to it', async () => {
    mockDocs();
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    render(<HowItWorksView />);
    const contents = await screen.findByRole('navigation', { name: 'Contents' });
    expect(within(contents).getAllByRole('link').map(a => a.textContent)).toEqual(['Getting started', 'Upcoming Service', 'Guests and following up']);
    fireEvent.click(within(contents).getByRole('link', { name: 'Guests and following up' }));
    expect(scrolled).toHaveBeenCalled();
    expect(scrolled.mock.contexts[0].id).toBe('how-guests');
  });

  test('a member sees no admin part, and downloads the PDF', async () => {
    mockDocs();
    render(<HowItWorksView />);
    const pdf = await screen.findByRole('link', { name: 'Download PDF' });
    expect(pdf).toHaveAttribute('href', '/api/how-it-works/pdf');
    expect(screen.queryByText('For admins')).toBeNull();
    expect(screen.queryByText('Admins only')).toBeNull();
  });

  test('an admin gets the admin sections, marked as theirs', async () => {
    mockDocs({ admin: true });
    render(<HowItWorksView />);
    const section = await screen.findByRole('region', { name: 'Accounts and access' });
    expect(within(section).getByText('Admins only')).toBeInTheDocument();
    expect(within(section).getByText('Approve it')).toBeInTheDocument();
    expect(screen.getAllByText('Admins only').length).toBe(2); // in the contents, and on the section
    expect(screen.getByRole('heading', { level: 2, name: 'Admin' })).toBeInTheDocument();
    expect(screen.getByText(/Members do not see those/)).toBeInTheDocument();
  });

  test('the search bar narrows the page to what mentions every word, and marks them', async () => {
    mockDocs();
    render(<HowItWorksView />);
    await screen.findByRole('navigation', { name: 'Contents' });
    expect(sectionTitles()).toHaveLength(3);

    fireEvent.change(search(), { target: { value: 'giving' } });
    expect(sectionTitles()).toEqual(['how-upcoming-service-title']);
    expect(screen.getByText('1 of 3 sections mentions that. Press Enter to jump to the first.')).toBeInTheDocument();
    expect(screen.getByText('giving').tagName).toBe('MARK');
    // Only the menus with something left in them stay.
    expect(screen.queryByRole('heading', { level: 2, name: 'The basics' })).toBeNull();

    // Every word has to be there, in any order; a table cell counts.
    fireEvent.change(search(), { target: { value: 'requests song' } });
    expect(sectionTitles()).toEqual(['how-upcoming-service-title']);
    // So do a flowchart's boxes, and the menu a section is under.
    fireEvent.change(search(), { target: { value: 'recorded' } });
    expect(sectionTitles()).toEqual(['how-upcoming-service-title', 'how-guests-title']);
    fireEvent.change(search(), { target: { value: 'church family' } });
    expect(sectionTitles()).toEqual(['how-guests-title']);
    // Bold words are found and marked too.
    fireEvent.change(search(), { target: { value: 'google' } });
    expect(screen.getByText('Google').tagName).toBe('MARK');
    expect(screen.getByText('Google').closest('strong')).not.toBeNull();
  });

  test('nothing found says so, and Clear or Escape brings everything back', async () => {
    mockDocs();
    render(<HowItWorksView />);
    await screen.findByRole('navigation', { name: 'Contents' });
    fireEvent.change(search(), { target: { value: 'potluck' } });
    expect(sectionTitles()).toEqual([]);
    expect(screen.queryByRole('navigation', { name: 'Contents' })).toBeNull();
    expect(screen.getByText(/Nothing here mentions that/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(sectionTitles()).toHaveLength(3);

    fireEvent.change(search(), { target: { value: 'potluck' } });
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(search()).toHaveValue('');
    expect(sectionTitles()).toHaveLength(3);
  });

  test('Enter jumps to the first match, and Show every section again clears the search', async () => {
    mockDocs();
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    render(<HowItWorksView />);
    await screen.findByRole('navigation', { name: 'Contents' });
    fireEvent.change(search(), { target: { value: 'follow' } });
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(scrolled.mock.contexts.at(-1).id).toBe('how-guests');

    // Enter with nothing found goes nowhere.
    const before = scrolled.mock.calls.length;
    fireEvent.change(search(), { target: { value: 'potluck' } });
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(scrolled.mock.calls.length).toBe(before);

    fireEvent.change(search(), { target: { value: 'follow' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show every section again' }));
    expect(search()).toHaveValue('');
    expect(sectionTitles()).toHaveLength(3);
  });

  test('a failed load says so', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: false, error: 'Database is away' }) })));
    render(<HowItWorksView />);
    expect(await screen.findByText('Database is away')).toBeInTheDocument();
  });
});
