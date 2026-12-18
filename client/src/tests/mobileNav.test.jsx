import { render, screen, fireEvent, within, act } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import MobileNav from '../components/MobileNav';

// The same shape App.jsx builds for an admin: five groups, fifteen items. As a
// row of whitespace-nowrap dropdowns this forced a 375px phone to 681px wide.
const GROUPS = [
  { id: 'worship',      label: 'Worship',           items: [
    { id: 'order', label: 'This Sunday' }, { id: 'songs', label: 'Songs We Sing' },
    { id: 'announcements', label: 'Announcements' } ] },
  { id: 'congregation', label: 'Our Church Family', items: [
    { id: 'assignments', label: 'Serving Schedule' }, { id: 'attendance', label: 'Attendance' } ] },
  { id: 'resources',    label: 'Grow',              items: [{ id: 'calendar', label: 'Church Calendar' }] },
  { id: 'me',           label: 'My Church',         items: [{ id: 'profile', label: 'My Household & Preferences' }] },
  { id: 'admin',        label: 'Church Office',     items: [
    { id: 'users', label: 'Members & Access' }, { id: 'database', label: 'Church Records' },
    { id: 'directory', label: 'Member Directory' } ] },
];

const panel = () => document.getElementById('mobile-nav-panel');

describe('MobileNav', () => {
  test('starts closed, showing where you are rather than a list', () => {
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />);
    expect(panel()).toBeNull();
    const button = screen.getByRole('button');
    expect(button).toHaveTextContent('Serving Schedule');
    expect(button).toHaveTextContent('Our Church Family');
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  test('says "Menu" when no tab belongs to a group', () => {
    render(<MobileNav groups={GROUPS} activeTab="nothing" onSelect={vi.fn()} />);
    expect(screen.getByRole('button')).toHaveTextContent('Menu');
  });

  test("lists every group, with only the current page's group open", () => {
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button'));

    for (const group of GROUPS) {
      const heading = within(panel()).getByRole('button', { name: new RegExp(`^${group.label}`) });
      expect(heading).toHaveAttribute('aria-expanded', group.id === 'congregation' ? 'true' : 'false');
    }
    expect(within(panel()).getByRole('button', { name: 'Serving Schedule' })).toBeInTheDocument();
    expect(within(panel()).queryByRole('button', { name: 'This Sunday' })).toBeNull();
    expect(within(panel()).queryByRole('button', { name: 'Member Directory' })).toBeNull();
  });

  test('a closed group shows how many pages it holds, and opens with a tap', () => {
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button'));
    const worship = within(panel()).getByRole('button', { name: /^Worship/ });
    expect(within(worship).getByLabelText('3 pages')).toBeInTheDocument();

    fireEvent.click(worship);
    expect(worship).toHaveAttribute('aria-expanded', 'true');
    for (const item of GROUPS[0].items) {
      expect(within(panel()).getByRole('button', { name: item.label })).toBeInTheDocument();
    }
    fireEvent.click(worship);
    expect(within(panel()).queryByRole('button', { name: 'This Sunday' })).toBeNull();
  });

  test('closing the current group still shows which page you are on', () => {
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button'));
    const family = within(panel()).getByRole('button', { name: /^Our Church Family/ });
    fireEvent.click(family);
    expect(family).toHaveTextContent('Serving Schedule');
  });

  test('each time it opens it starts again from the current group', () => {
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />);
    const menu = screen.getByRole('button');
    fireEvent.click(menu);
    fireEvent.click(within(panel()).getByRole('button', { name: /^Worship/ }));
    fireEvent.click(menu);
    fireEvent.click(menu);
    expect(within(panel()).getByRole('button', { name: /^Worship/ })).toHaveAttribute('aria-expanded', 'false');
  });

  test('with no current page every group starts closed', () => {
    render(<MobileNav groups={GROUPS} activeTab="nothing" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button'));
    expect(within(panel()).queryAllByRole('button', { expanded: true })).toHaveLength(0);
  });

  test('marks the current item', () => {
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button'));
    expect(within(panel()).getByRole('button', { name: 'Serving Schedule' }).className).toMatch(/font-semibold/);
    expect(within(panel()).getByRole('button', { name: 'Attendance' }).className).not.toMatch(/font-semibold/);
  });

  test('selecting an item reports it and closes the folder', () => {
    const onSelect = vi.fn();
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(within(panel()).getByRole('button', { name: /^Church Office/ }));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Member Directory' }));

    expect(onSelect).toHaveBeenCalledWith('directory');
    expect(panel()).toBeNull();
  });

  test('closes on Escape', () => {
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button'));
    expect(panel()).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(panel()).toBeNull();
  });

  test('closes when you tap outside it', () => {
    render(
      <div>
        <MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />
        <button>elsewhere</button>
      </div>
    );
    fireEvent.click(screen.getByRole('button', { name: /Serving Schedule/ }));
    expect(panel()).not.toBeNull();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'elsewhere' }));
    expect(panel()).toBeNull();
  });

  test('stays open when you tap inside it', () => {
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button'));
    fireEvent.mouseDown(within(panel()).getByText('Worship'));
    expect(panel()).not.toBeNull();
  });

  test('renders only the groups it is given, so a member sees no Church Office folder', () => {
    const memberGroups = GROUPS.filter(g => g.id !== 'admin');
    render(<MobileNav groups={memberGroups} activeTab="assignments" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button'));
    expect(within(panel()).queryByText('Church Office')).toBeNull();
    expect(within(panel()).queryByRole('button', { name: /^Church Office/ })).toBeNull();
  });
});

// On a phone, 100vh is the height with the browser's toolbars hidden, so a
// panel sized from it ran under Safari's bottom bar and its last groups could
// not be reached. It is sized from what is really visible instead.
describe('MobileNav — fitting the screen', () => {
  let barBottom;
  let viewport;

  function phone({ visible = 664, layout = 844, bar = 108 } = {}) {
    barBottom = bar;
    viewport = Object.assign(new EventTarget(), { height: visible, offsetTop: 0 });
    vi.stubGlobal('visualViewport', viewport);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(layout);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      return { top: barBottom - 44, bottom: barBottom, left: 0, right: 390, width: 390, height: 44, x: 0, y: barBottom - 44 };
    });
  }
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  test('hangs from the bottom of the bar and stops at the bottom of what can be seen', () => {
    phone({ visible: 664, layout: 844, bar: 108 });
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button'));
    expect(panel().style.top).toBe('108px');
    // 664 visible − 108 above it — not 844 − 7rem, which ran past the toolbar.
    expect(panel().style.maxHeight).toBe('556px');
    expect(panel().className).toMatch(/overflow-y-auto/);
    expect(panel().className).not.toMatch(/100vh/);
  });

  test('measures again when the toolbars come or go, or the bar sticks to the top', () => {
    phone({ visible: 664, bar: 108 });
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button'));

    viewport.height = 600;                        // Safari's toolbars slide back in
    act(() => { viewport.dispatchEvent(new Event('resize')); });
    expect(panel().style.maxHeight).toBe('492px');

    barBottom = 44;                               // scrolled: the bar is now stuck at the top
    act(() => { window.dispatchEvent(new Event('scroll')); });
    expect(panel().style.top).toBe('44px');
    expect(panel().style.maxHeight).toBe('556px');
  });

  test('without visualViewport, falls back to the window height', () => {
    vi.stubGlobal('visualViewport', undefined);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(700);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 56, bottom: 100, left: 0, right: 390, width: 390, height: 44 });
    render(<MobileNav groups={GROUPS} activeTab="assignments" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button'));
    expect(panel().style.maxHeight).toBe('600px');
  });
});
