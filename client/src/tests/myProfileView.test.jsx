import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import MyProfileView from '../components/MyProfileView';
import { EMPTY_WORK } from '../lib/work';
import { stubPhotoResizing, uploadFromResizer } from './helpers/photoResizing';

// My Household: the member's own card and the rest of their household, email
// choices, the directory download, the Work & School nudge and the family
// photo. The first steps are in profile.test.jsx.

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const RAY = {
  id: 1, name: 'Ray Harris', address: '12 Oak St', city: 'Harvest', state: 'AL', zip: '35749',
  phone: '', cell: '(256) 555-0101', email: 'ray@example.com', notes: '', gender: 'male',
  worship: { preferences: { 'Song Leader': 'preferred', Usher: 'mystery' }, notes: '' },
  work: { ...EMPTY_WORK },
  has_family_photo: false,
};
const SAM = {
  id: 2, name: 'Sam Harris', address: '12 Oak St', city: 'Harvest', state: 'AL', zip: '35749',
  phone: '', cell: '', email: '', notes: '',
  worship: { preferences: {}, notes: '' },
  work: { ...EMPTY_WORK },
};

function mockApi({ me = {}, routes = {} } = {}) {
  const payload = {
    success: true, linked: true, person: RAY, household: [RAY, SAM],
    notifications: { monthlyReport: true, weeklyEmail: false },
    canEdit: true, ...me,
  };
  const fetchMock = vi.fn((url, opts = {}) => {
    const key = `${opts.method || 'GET'} ${url}`;
    if (key in routes) {
      const r = routes[key];
      return typeof r === 'function' ? r(opts) : respond(r);
    }
    if (url === '/api/profile/me') return respond(payload);
    if (url === '/api/work/categories') return respond({ success: true, categories: [] });
    return respond({ success: false, error: `unexpected ${key}` });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const card = name => screen.getByRole('heading', { level: 3, name }).closest('.card');

// Each card is a short list of parts that open one at a time.
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const openPart = (scope, title) =>
  fireEvent.click(scope.getByRole('button', { name: new RegExp(`^${escape(title)}`) }));

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('MyProfileView — loading', () => {
  test('shows a spinner, then the page', async () => {
    mockApi();
    const { container } = render(<MyProfileView user={{ role: 'approved' }} />);
    expect(container.querySelector('.animate-spin')).toBeInTheDocument();
    expect(await screen.findByText('Ray Harris')).toBeInTheDocument();
    expect(container.querySelector('.animate-spin')).not.toBeInTheDocument();
  });

  test('a reply that is not JSON shows a plain error', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('html')) })));
    render(<MyProfileView user={{}} />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });
});

describe('MyProfileView — household cards', () => {
  test('your card starts open; the others are closed with a summary', async () => {
    mockApi();
    render(<MyProfileView user={{}} />);
    await screen.findByText('Ray Harris');
    const ray = card('Ray Harris');
    // A level the page does not know is shown as it came.
    expect(within(ray).getByText('Song Leader (Glad to) · Usher (mystery)')).toBeInTheDocument();
    expect(within(ray).getByRole('button', { expanded: true })).toBeInTheDocument();

    const sam = card('Sam Harris');
    expect(within(sam).getByText('No worship preferences set')).toBeInTheDocument();
    expect(within(sam).queryByText('Contact details')).not.toBeInTheDocument();
    expect(screen.getByText('(1)')).toBeInTheDocument();

    fireEvent.click(within(sam).getAllByRole('button')[0]);
    expect(within(sam).getByText('Contact details')).toBeInTheDocument();
    fireEvent.click(within(ray).getAllByRole('button')[0]);
    expect(within(ray).queryByText('Contact details')).not.toBeInTheDocument();
  });

  test('shows the work line under a name once there is one', async () => {
    mockApi({ me: { household: [RAY, { ...SAM, work: { ...EMPTY_WORK, occupation_title: 'Welder' } }] } });
    render(<MyProfileView user={{}} />);
    await screen.findByText('Sam Harris');
    expect(within(card('Sam Harris')).getByText('Welder')).toBeInTheDocument();
    // Somebody has work, so no nudge.
    expect(screen.queryByText('Add your work and school')).not.toBeInTheDocument();
  });

  test('a living-alone member sees no household list', async () => {
    mockApi({ me: { household: [RAY] } });
    render(<MyProfileView user={{}} />);
    await screen.findByText('Ray Harris');
    expect(screen.queryByRole('heading', { level: 3, name: /My household/ })).not.toBeInTheDocument();
    expect(screen.getByText(/One picture for everybody at your address\./)).toBeInTheDocument();
  });

  test('saving contact details updates the card and says Saved', async () => {
    const fetchMock = mockApi({ routes: { 'PATCH /api/profile/person/1': { success: true, person: { ...RAY, name: 'Raymond Harris', gender: '' } } } });
    render(<MyProfileView user={{}} />);
    await screen.findByText('Ray Harris');
    const ray = card('Ray Harris');
    openPart(within(ray), 'Contact details');
    const save = within(ray).getByRole('button', { name: 'Save details' });
    expect(save).toBeDisabled();

    fireEvent.change(within(ray).getByDisplayValue('Ray Harris'), { target: { value: 'Raymond Harris' } });
    fireEvent.change(within(ray).getByLabelText('Gender'), { target: { value: '' } });
    fireEvent.click(save);

    expect(await screen.findByRole('heading', { level: 3, name: 'Raymond Harris' })).toBeInTheDocument();
    expect(within(card('Raymond Harris')).getByText('Saved')).toBeInTheDocument();
    const patch = fetchMock.mock.calls.find(([, o]) => o?.method === 'PATCH');
    expect(JSON.parse(patch[1].body)).toMatchObject({ name: 'Raymond Harris', gender: '', cell: '(256) 555-0101' });
  });

  test('contact boxes open the right phone keyboard, and only the address autofills', async () => {
    mockApi();
    render(<MyProfileView user={{}} />);
    await screen.findByText('Ray Harris');
    const ray = card('Ray Harris');
    openPart(within(ray), 'Contact details');
    // The address on file is one line until Change is pressed.
    expect(within(ray).getByText('12 Oak St, Harvest, AL 35749')).toBeInTheDocument();
    expect(within(ray).queryByPlaceholderText('123 Main St')).not.toBeInTheDocument();
    fireEvent.click(within(ray).getByRole('button', { name: 'Change' }));
    expect(within(ray).getByText(/changes the address for Ray only/)).toBeInTheDocument();
    const cell = within(ray).getByDisplayValue('(256) 555-0101');
    expect(cell).toHaveAttribute('type', 'tel');
    expect(cell).toHaveAttribute('autocomplete', 'off');
    const email = within(ray).getByDisplayValue('ray@example.com');
    expect(email).toHaveAttribute('type', 'text');
    expect(email).toHaveAttribute('inputmode', 'email');
    expect(within(ray).getByPlaceholderText('35749')).toHaveAttribute('autocomplete', 'postal-code');
    expect(within(ray).getByPlaceholderText('123 Main St')).toHaveAttribute('autocomplete', 'street-address');
    expect(within(ray).getByPlaceholderText('First Last')).toHaveAttribute('autocomplete', 'off');
  });

  test('saving another member\'s details updates only that card', async () => {
    mockApi({ routes: { 'PATCH /api/profile/person/2': { success: true, person: { ...SAM, cell: '(256) 555-0199' } } } });
    render(<MyProfileView user={{}} />);
    await screen.findByText('Sam Harris');
    const sam = card('Sam Harris');
    fireEvent.click(within(sam).getAllByRole('button')[0]);
    openPart(within(sam), 'Contact details');
    fireEvent.change(within(sam).getByPlaceholderText('(256) 555-0101'), { target: { value: '(256) 555-0199' } });
    fireEvent.click(within(sam).getByRole('button', { name: 'Save details' }));
    expect(await within(sam).findByText('Saved')).toBeInTheDocument();
    expect(within(sam).getByDisplayValue('(256) 555-0199')).toBeInTheDocument();
    expect(card('Ray Harris')).toBeInTheDocument();
  });

  test('says why contact details could not be saved', async () => {
    mockApi({ routes: { 'PATCH /api/profile/person/1': { success: false, error: 'Email already used' } } });
    render(<MyProfileView user={{}} />);
    await screen.findByText('Ray Harris');
    const ray = card('Ray Harris');
    openPart(within(ray), 'Contact details');
    fireEvent.change(within(ray).getByDisplayValue('ray@example.com'), { target: { value: 'jo@example.com' } });
    fireEvent.click(within(ray).getByRole('button', { name: 'Save details' }));
    expect(await within(ray).findByText('Email already used')).toBeInTheDocument();
    expect(within(ray).queryByText('Saved')).not.toBeInTheDocument();
  });

  test('worship preferences save to the worship endpoint', async () => {
    const fetchMock = mockApi({ routes: { 'PUT /api/profile/person/1/worship': { success: true, person: { ...RAY, worship: { preferences: {}, notes: '' } } } } });
    render(<MyProfileView user={{}} />);
    await screen.findByText('Ray Harris');
    const ray = card('Ray Harris');
    openPart(within(ray), 'Worship role preferences');
    const group = within(ray).getByRole('group', { name: 'Song Leader preference' });
    fireEvent.click(within(group).getByRole('button', { name: /glad to/i }));
    fireEvent.click(within(ray).getByRole('button', { name: /save preferences/i }));

    expect(await within(ray).findByText('No worship preferences set')).toBeInTheDocument();
    const put = fetchMock.mock.calls.find(([u]) => u === '/api/profile/person/1/worship');
    expect(JSON.parse(put[1].body).preferences['Song Leader']).toBeNull();
  });

  test('read-only: the gender hint, nudge and photo buttons are not shown', async () => {
    mockApi({ me: { canEdit: false } });
    render(<MyProfileView user={{}} />);
    await screen.findByText('Ray Harris');
    expect(screen.queryByText(/men of the congregation can sign up/)).not.toBeInTheDocument();
    expect(screen.queryByText('Add your work and school')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a family photo' })).not.toBeInTheDocument();
    openPart(within(card('Ray Harris')), 'Contact details');
    expect(within(card('Ray Harris')).getByLabelText('Gender')).toBeDisabled();
    // An address on file is shown, with no Change button.
    expect(within(card('Ray Harris')).queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });
});

describe('MyProfileView — email', () => {
  test('both start on unless turned off, and a change is saved', async () => {
    const fetchMock = mockApi({ routes: { 'PATCH /api/profile/notifications': { success: true, notifications: { monthlyReport: false, weeklyEmail: false } } } });
    render(<MyProfileView user={{}} />);
    const monthly = await screen.findByRole('checkbox', { name: /Monthly schedule summary/ });
    const weekly  = screen.getByRole('checkbox', { name: /Your week, every Sunday/ });
    expect(monthly).toBeChecked();
    expect(weekly).not.toBeChecked();

    fireEvent.click(monthly);
    expect(monthly).toBeDisabled();
    await waitFor(() => expect(monthly).not.toBeChecked());
    expect(monthly).toBeEnabled();
    const patch = fetchMock.mock.calls.find(([u]) => u === '/api/profile/notifications');
    expect(JSON.parse(patch[1].body)).toEqual({ monthlyReport: false });
  });

  test('with no choices saved yet, both are on', async () => {
    mockApi({ me: { notifications: undefined } });
    render(<MyProfileView user={{}} />);
    expect(await screen.findByRole('checkbox', { name: /Monthly schedule summary/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Your week, every Sunday/ })).toBeChecked();
  });

  test('says why a change could not be saved, and leaves the box as it was', async () => {
    mockApi({ routes: { 'PATCH /api/profile/notifications': { success: false, error: 'Try again later' } } });
    render(<MyProfileView user={{}} />);
    const weekly = await screen.findByRole('checkbox', { name: /Your week, every Sunday/ });
    fireEvent.click(weekly);
    expect(await screen.findByText('Try again later')).toBeInTheDocument();
    expect(weekly).not.toBeChecked();
  });
});

describe('MyProfileView — the directory on your phone', () => {
  test.each([['approved'], ['admin']])('a %s member gets the contacts download', async role => {
    mockApi();
    render(<MyProfileView user={{ role }} />);
    const region = await screen.findByRole('region', { name: 'The directory on your phone' });
    expect(within(region).getByRole('link', { name: /Add the directory to my phone/ })).toHaveAttribute('href', '/api/profile/directory.vcf');
  });

  test('an account still waiting does not', async () => {
    mockApi();
    render(<MyProfileView user={{ role: 'pending' }} />);
    await screen.findByText('Ray Harris');
    expect(screen.queryByRole('region', { name: 'The directory on your phone' })).not.toBeInTheDocument();
  });

  test('an unlinked approved account still gets the download and email choices', async () => {
    mockApi({ me: { linked: false, person: null, household: [] } });
    render(<MyProfileView user={{ role: 'approved' }} />);
    expect(await screen.findByRole('region', { name: 'The directory on your phone' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Monthly schedule summary/ })).toBeInTheDocument();
    expect(screen.queryByText(/yours is/)).not.toBeInTheDocument();
  });

  test('an unlinked account can still change its email choices', async () => {
    mockApi({
      me: { linked: false, person: null, household: [] },
      routes: { 'PATCH /api/profile/notifications': { success: true, notifications: { monthlyReport: true, weeklyEmail: true } } },
    });
    render(<MyProfileView user={null} />);
    const weekly = await screen.findByRole('checkbox', { name: /Your week, every Sunday/ });
    fireEvent.click(weekly);
    await waitFor(() => expect(weekly).toBeChecked());
  });
});

describe('MyProfileView — the Work & School nudge', () => {
  test('shows until put away, and stays away on this device', async () => {
    mockApi();
    const { unmount } = render(<MyProfileView user={{}} />);
    expect(await screen.findByText('Add your work and school')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText('Add your work and school')).not.toBeInTheDocument();
    expect(localStorage.getItem('capshaw.workNudge.dismissed')).toBe('1');
    unmount();

    render(<MyProfileView user={{}} />);
    await screen.findByText('Ray Harris');
    expect(screen.queryByText('Add your work and school')).not.toBeInTheDocument();
  });

  test('copes when the browser will not store anything', async () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('private'); });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('private'); });
    try {
      mockApi();
      render(<MyProfileView user={{}} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
      expect(screen.queryByText('Add your work and school')).not.toBeInTheDocument();
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });
});

describe('MyProfileView — the family photo', () => {
  test('a new family photo updates everybody at the address', async () => {
    const withPhoto = p => ({ ...p, has_family_photo: true });
    const fetchMock = mockApi({ routes: {
      'PUT /api/profile/person/1/family-photo': { success: true, household: [withPhoto(RAY), withPhoto(SAM)] },
    } });
    render(<MyProfileView user={{}} />);
    const region = await screen.findByRole('region', { name: 'Family photo' });
    expect(within(region).getByText(/\(2 people\)/)).toBeInTheDocument();

    const undo = stubPhotoResizing();
    const file = new File(['x'], 'family.jpg', { type: 'image/jpeg' });
    fireEvent.change(within(region).getByLabelText('Add a family photo'), { target: { files: [file] } });
    await uploadFromResizer();

    expect(await within(region).findByRole('button', { name: 'Replace family photo' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/profile/person/1/family-photo', expect.objectContaining({ method: 'PUT' }));
    // Ray's own photo section now offers cropping from the family photo.
    openPart(within(card('Ray Harris')), 'Photo');
    expect(within(card('Ray Harris')).getByRole('button', { name: 'Crop from family photo' })).toBeInTheDocument();
    undo();
  });

  test('a household reply without you in it keeps your own card', async () => {
    mockApi({ routes: { 'PUT /api/profile/person/1/family-photo': { success: true, household: [SAM] } } });
    render(<MyProfileView user={{}} />);
    const region = await screen.findByRole('region', { name: 'Family photo' });
    const undo = stubPhotoResizing();
    fireEvent.change(within(region).getByLabelText('Add a family photo'), { target: { files: [new File(['x'], 'f.jpg', { type: 'image/jpeg' })] } });
    await uploadFromResizer();
    await waitFor(() => expect(within(region).queryByText(/people\)/)).not.toBeInTheDocument());
    expect(card('Ray Harris')).toBeInTheDocument();
    expect(card('Sam Harris')).toBeInTheDocument();
    undo();
  });
});

describe('MyProfileView — what a child may change', () => {
  // Signed in as Sam, a child: only Sam's own card can be changed, and the
  // family photo is a parent's to change.
  const asChild = () => mockApi({
    me: {
      person: { ...SAM, can_edit: true },
      household: [{ ...RAY, can_edit: false }, { ...SAM, can_edit: true }],
      canEditHousehold: false,
    },
  });

  test('their own card can be saved, a parent\'s is read-only', async () => {
    asChild();
    render(<MyProfileView user={{ role: 'approved' }} />);
    await screen.findByText('Ray Harris');
    openPart(within(card('Sam Harris')), 'Contact details');
    expect(within(card('Sam Harris')).getByRole('button', { name: 'Save details' })).toBeInTheDocument();

    const ray = card('Ray Harris');
    fireEvent.click(within(ray).getAllByRole('button', { expanded: false })[0]);
    expect(within(ray).getByText('Contact details')).toBeInTheDocument();
    openPart(within(ray), 'Contact details');
    expect(within(ray).getByDisplayValue('Ray Harris')).toBeDisabled();
    expect(within(ray).queryByRole('button', { name: 'Save details' })).not.toBeInTheDocument();
  });

  test('the family photo has no buttons, and the page says a parent can change everyone', async () => {
    asChild();
    render(<MyProfileView user={{ role: 'approved' }} />);
    await screen.findByText('Ray Harris');
    const photo = screen.getByRole('region', { name: 'Family photo' });
    expect(within(photo).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText(/A parent in your household can change everyone/)).toBeInTheDocument();
  });

  test('a parent sees every card editable and no such note', async () => {
    mockApi({ me: { household: [{ ...RAY, can_edit: true }, { ...SAM, can_edit: true }], canEditHousehold: true } });
    render(<MyProfileView user={{ role: 'approved' }} />);
    await screen.findByText('Ray Harris');
    expect(screen.queryByText(/A parent in your household can change everyone/)).not.toBeInTheDocument();
    const photo = screen.getByRole('region', { name: 'Family photo' });
    expect(within(photo).getByRole('button', { name: 'Add a family photo' })).toBeInTheDocument();
  });
});

// One of the four parts of Settings, by its heading.
const part = name => screen.getByRole('heading', { level: 2, name }).closest('section');

describe('MyProfileView — Settings sections', () => {
  test('the page is Settings, in four parts with a link to each', async () => {
    mockApi();
    render(<MyProfileView user={{ role: 'approved' }} />);
    await screen.findByText('Ray Harris');
    expect(screen.getByRole('heading', { level: 2, name: 'Settings' })).toBeInTheDocument();
    const links = within(screen.getByRole('navigation', { name: 'Settings sections' })).getAllByRole('link');
    expect(links.map(a => a.textContent)).toEqual(['Your details', 'Household', 'Notifications', 'Display']);
    for (const name of ['Your details', 'Household', 'Notifications', 'Display']) {
      expect(part(name)).toBeInTheDocument();
    }
    // Each card sits in its own part.
    expect(within(part('Your details')).getByText('Ray Harris')).toBeInTheDocument();
    expect(within(part('Household')).getByText('Sam Harris')).toBeInTheDocument();
    expect(within(part('Notifications')).getByText('Monthly schedule summary')).toBeInTheDocument();
    expect(within(part('Display')).getByRole('region', { name: 'Display' })).toBeInTheDocument();
  });

  test('a link to a part scrolls to it', async () => {
    mockApi();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<MyProfileView user={{ role: 'approved' }} />);
    await screen.findByText('Ray Harris');
    fireEvent.click(screen.getByRole('link', { name: 'Notifications' }));
    expect(scroll).toHaveBeenCalled();
    expect(scroll.mock.contexts.at(-1).id).toBe('settings-notifications');
  });

  test('opening on a named part scrolls there once the page has drawn', async () => {
    mockApi();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<MyProfileView user={{ role: 'approved' }} initialSection="notifications" />);
    await screen.findByText('Ray Harris');
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(scroll.mock.contexts[0].id).toBe('settings-notifications');
  });

  test('a sign-in with no directory match still gets Notifications and Display', async () => {
    mockApi({ me: { linked: false, person: null, household: [] } });
    render(<MyProfileView user={{ role: 'approved', email: 'x@example.com' }} />);
    expect(await screen.findByText(/isn.t matched to anyone/)).toBeInTheDocument();
    expect(part('Notifications')).toBeInTheDocument();
    expect(part('Display')).toBeInTheDocument();
  });
});
