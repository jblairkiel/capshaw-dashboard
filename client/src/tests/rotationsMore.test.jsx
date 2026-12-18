import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import RotationsView from '../components/RotationsView';

// More of Rotations: refusals, renaming and deleting a rotation, removing
// somebody from the line or a turn from the history, the retired filter, the
// empty states and the portal-only notices.

const PEOPLE = [
  { id: 1, name: 'Ann Bell' }, { id: 2, name: 'Beth Cole' }, { id: 3, name: 'Cara Dean' }, { id: 4, name: 'Ruth Hale' },
];

const card = (over = {}) => ({
  id: 7, name: 'Baby showers', description: '', active: true, memberCount: 1,
  nextUp: null, nextTurn: null, youAreNext: false, canRun: false, ...over,
});

const member = (directoryId, name, place, over = {}) => ({
  directoryId, name, place, sittingOut: false, next: place === 1, mine: false, ...over,
});

const detail = (over = {}) => ({
  id: 7, name: 'Baby showers', description: 'Hosting the next baby shower.', active: true,
  canRun: true, canManage: true,
  nextUp: { directoryId: 1, name: 'Ann Bell' },
  members: [member(1, 'Ann Bell', 1, { mine: true }), member(2, 'Beth Cole', 2, { sittingOut: true })],
  coordinators: [{ directoryId: 4, name: 'Ruth Hale' }],
  upcoming: [],
  history: [{ id: 50, directoryId: 2, name: 'Beth Cole', date: '', note: '', mine: true }],
  ...over,
});

function mockApi(routes) {
  const fetchMock = vi.fn((url, opts = {}) => {
    const body = routes(String(url), opts);
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const calls = (fetchMock, method, path) => fetchMock.mock.calls.filter(([u, o = {}]) => (o.method || 'GET') === method && String(u) === path);

// A rotation page whose GET answers `current`; `extra` answers anything else.
function rotationApi(start = detail(), extra = () => null) {
  let current = start;
  return mockApi((url, opts) => {
    const answer = extra(url, opts);
    if (answer) { if (answer.rotation) current = answer.rotation; return answer; }
    if (url === '/api/rotations/people') return { success: true, people: PEOPLE };
    if (url === '/api/rotations/7') return { success: true, rotation: current };
    return { success: true, canManage: true, rotations: [card({ canRun: true })] };
  });
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

describe('the list', () => {
  test('a failure to load says why', async () => {
    mockApi(() => ({ success: false, error: 'Rotations are down' }));
    render(<RotationsView />);
    expect(await screen.findByText('Rotations are down')).toBeInTheDocument();
  });

  test('a reply that is not JSON still ends in a message', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('html')) })));
    render(<RotationsView />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  test('with none yet, a member is told so and whoever holds Rotations is told how to start one', async () => {
    mockApi(() => ({ success: true, canManage: false, rotations: [] }));
    const { unmount } = render(<RotationsView />);
    expect(await screen.findByText('There are no rotations yet.')).toBeInTheDocument();
    unmount();

    mockApi(url => (url === '/api/rotations/people' ? { success: true, people: [] } : { success: true, canManage: true, rotations: [] }));
    render(<RotationsView />);
    expect(await screen.findByText(/Choose Start a rotation for anything/)).toBeInTheDocument();
  });

  test('a retired rotation and an empty one are marked, and the coordinator is reminded', async () => {
    mockApi(url => (url === '/api/rotations/people'
      ? { success: true, people: PEOPLE }
      : { success: true, canManage: false, rotations: [card({ active: false, canRun: true, description: 'A short line' })] }));
    render(<RotationsView />);
    const button = await screen.findByRole('button', { name: 'Open Baby showers' });
    expect(within(button).getByText('Retired')).toBeInTheDocument();
    expect(within(button).getByText('nobody yet')).toBeInTheDocument();
    expect(within(button).getByText('A short line')).toBeInTheDocument();
    expect(button).toHaveTextContent('1 person · you coordinate this');
  });

  test('"Show retired" asks the server for retired rotations too', async () => {
    const fetchMock = mockApi(url => (url === '/api/rotations/people'
      ? { success: true, people: PEOPLE }
      : { success: true, canManage: true, rotations: [card()] }));
    render(<RotationsView />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Show retired' }));
    await waitFor(() => expect(calls(fetchMock, 'GET', '/api/rotations?retired=1')).toHaveLength(1));
  });

  test('a directory that cannot be loaded leaves an empty picker rather than an error', async () => {
    mockApi(url => (url === '/api/rotations/people'
      ? { success: false, error: 'nope' }
      : { success: true, canManage: true, rotations: [] }));
    render(<RotationsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start a rotation' }));
    const picker = await screen.findByLabelText('Choose a coordinator');
    expect(within(picker).getByRole('option', { name: 'Everybody in the directory is already here' })).toBeInTheDocument();
  });
});

describe('starting a rotation', () => {
  async function openForm(post) {
    const fetchMock = mockApi((url, opts) => {
      if (url === '/api/rotations/people') return { success: true, people: PEOPLE };
      if (url === '/api/rotations' && opts.method === 'POST') return post;
      return { success: true, canManage: true, rotations: [] };
    });
    render(<RotationsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start a rotation' }));
    await screen.findByLabelText('Name');
    return fetchMock;
  }

  test('a coordinator chosen by mistake can be taken off before starting', async () => {
    const fetchMock = await openForm({ success: false, error: 'That name is taken' });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Teachers' } });
    fireEvent.change(screen.getByLabelText('What a turn is (optional)'), { target: { value: 'A quarter' } });
    fireEvent.change(screen.getByLabelText('Choose a coordinator'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.change(screen.getByLabelText('Choose a coordinator'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Beth Cole' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start it' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That name is taken');
    expect(JSON.parse(calls(fetchMock, 'POST', '/api/rotations')[0][1].body)).toEqual({
      name: 'Teachers', description: 'A quarter', coordinatorIds: [3],
    });
    expect(screen.getByRole('button', { name: 'Start it' })).not.toBeDisabled();
  });

  test('Cancel closes the form', async () => {
    await openForm();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('region', { name: 'Start a rotation' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start a rotation' })).toBeInTheDocument();
  });
});

describe('one rotation', () => {
  test('a rotation that cannot be loaded for another reason shows that reason', async () => {
    mockApi(url => (url === '/api/rotations/7' ? { success: false, error: 'Not allowed' } : { success: true, canManage: false, rotations: [] }));
    render(<RotationsView initialRotationId={7} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed');
  });

  test('says when you are next, who sits out, and a turn with no date', async () => {
    rotationApi();
    render(<RotationsView initialRotationId={7} />);
    const next = await screen.findByRole('region', { name: 'Next up' });
    expect(within(next).getByText("That's you")).toBeInTheDocument();
    const line = screen.getByRole('list', { name: 'Baby showers in order' });
    expect(within(line).getByText('You')).toBeInTheDocument();
    expect(within(line).getByText('Sitting out')).toBeInTheDocument();
    expect(within(line).getByRole('button', { name: 'Back in' })).toBeInTheDocument();
    const history = screen.getByRole('region', { name: 'History' });
    expect(within(history).getByText('No date')).toBeInTheDocument();
    expect(within(history).getByText('(you)')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Upcoming' })).toHaveTextContent('Nothing booked yet.');
  });

  test('an empty rotation with no coordinator says so, and offers no turn to give', async () => {
    rotationApi(detail({ members: [], nextUp: null, coordinators: [], history: [], canManage: false }));
    render(<RotationsView initialRotationId={7} />);
    expect(await screen.findByText('No coordinator yet')).toBeInTheDocument();
    expect(screen.getByText('Nobody is in this rotation yet. Add people below.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Next up' })).toHaveTextContent('Nobody yet');
    expect(screen.queryByRole('form', { name: 'Give a turn' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'History' })).toHaveTextContent('No turns written down yet.');
  });

  test('a retired rotation is marked and offers no turn to give', async () => {
    rotationApi(detail({ active: false }));
    render(<RotationsView initialRotationId={7} />);
    expect(await screen.findByRole('button', { name: 'Bring it back' })).toBeInTheDocument();
    expect(screen.getByText('Retired')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Give a turn' })).not.toBeInTheDocument();
  });

  test('the link is shown to copy by hand when the clipboard is refused', async () => {
    rotationApi();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) }, configurable: true });
    render(<RotationsView initialRotationId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
    const box = await screen.findByRole('textbox', { name: 'Link to this rotation' });
    fireEvent.focus(box);
    expect(box.value).toBe(`${window.location.origin}/?page=rotations&rotation=7`);
    delete navigator.clipboard;
  });
});

describe('giving a turn', () => {
  test('with nobody next up, somebody must be chosen first', async () => {
    const fetchMock = rotationApi(
      detail({ nextUp: null, members: [member(2, 'Beth Cole', 1, { next: false, sittingOut: true })] }),
      (url, opts) => (url === '/api/rotations/7/turns' && opts.method === 'POST'
        ? { success: true, rotation: detail(), given: { name: 'Beth Cole', emailed: false, notified: true } }
        : null),
    );
    render(<RotationsView initialRotationId={7} />);
    const form = await screen.findByRole('form', { name: 'Give a turn' });
    expect(within(form).getByRole('button', { name: 'Give the turn' })).toBeDisabled();
    expect(within(form).getByText(/They go to the back of the line/)).toBeInTheDocument();
    expect(within(form).getByRole('option', { name: 'Beth Cole (sitting out)' })).toBeInTheDocument();

    fireEvent.change(within(form).getByLabelText('To'), { target: { value: '2' } });
    fireEvent.change(within(form).getByLabelText('On'), { target: { value: '' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Give the turn to Beth Cole' }));

    expect(await screen.findByText(/Beth Cole has been told about their turn in the portal/)).toBeInTheDocument();
    const sent = JSON.parse(calls(fetchMock, 'POST', '/api/rotations/7/turns')[0][1].body);
    expect(sent).toEqual({ directoryId: 2, note: '' });
  });

  test('somebody with neither address nor account is to be told in person; the next one in the portal', async () => {
    rotationApi(detail(), (url, opts) => (url === '/api/rotations/7/turns' && opts.method === 'POST'
      ? { success: true, rotation: detail(), given: { name: 'Ann Bell', emailed: false, notified: false }, told: { name: 'Beth Cole', emailed: false, notified: true } }
      : null));
    render(<RotationsView initialRotationId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Give the turn to Ann Bell' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Ann Bell has no email address or account here — please tell them about their turn in person. Beth Cole is next up and has been told in the portal (there is no email address on file).',
    );
  });

  test('a refused turn says why', async () => {
    rotationApi(detail(), url => (url === '/api/rotations/7/turns' ? { success: false, error: 'Date is not valid' } : null));
    render(<RotationsView initialRotationId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Give the turn to Ann Bell' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Date is not valid');
  });
});

describe('the line', () => {
  test('moving somebody down sends the new order', async () => {
    const fetchMock = rotationApi(detail(), url => (url === '/api/rotations/7/order' ? { success: true, rotation: detail() } : null));
    render(<RotationsView initialRotationId={7} />);
    const line = await screen.findByRole('list', { name: 'Baby showers in order' });
    expect(within(line).getByRole('button', { name: 'Move Ann Bell up' })).toBeDisabled();
    expect(within(line).getByRole('button', { name: 'Move Beth Cole down' })).toBeDisabled();
    fireEvent.click(within(line).getByRole('button', { name: 'Move Ann Bell down' }));
    await waitFor(() => expect(calls(fetchMock, 'PUT', '/api/rotations/7/order')).toHaveLength(1));
    expect(JSON.parse(calls(fetchMock, 'PUT', '/api/rotations/7/order')[0][1].body)).toEqual({ order: [2, 1] });
  });

  test('removing somebody asks first, and only removes on yes', async () => {
    const fetchMock = rotationApi(detail(), (url, opts) => (url === '/api/rotations/7/members/2' && opts.method === 'DELETE'
      ? { success: true, rotation: detail({ members: [member(1, 'Ann Bell', 1)] }) }
      : null));
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<RotationsView initialRotationId={7} />);
    const line = await screen.findByRole('list', { name: 'Baby showers in order' });
    const remove = within(line).getAllByRole('button', { name: 'Remove' })[1];

    fireEvent.click(remove);
    expect(confirmSpy).toHaveBeenCalledWith('Take Beth Cole out of Baby showers?');
    expect(calls(fetchMock, 'DELETE', '/api/rotations/7/members/2')).toHaveLength(0);

    fireEvent.click(remove);
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Baby showers in order' })).queryByText('Beth Cole')).not.toBeInTheDocument());
    expect(calls(fetchMock, 'DELETE', '/api/rotations/7/members/2')).toHaveLength(1);
  });

  test('a past turn is taken out of the history without moving anybody', async () => {
    const fetchMock = rotationApi(detail(), (url, opts) => (url === '/api/rotations/7/turns/50' && opts.method === 'DELETE'
      ? { success: true, rotation: detail({ history: [] }) }
      : null));
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<RotationsView initialRotationId={7} />);
    const history = await screen.findByRole('region', { name: 'History' });
    fireEvent.click(within(history).getByRole('button', { name: 'Remove' }));
    expect(confirmSpy).toHaveBeenCalledWith("Take Beth Cole's turn out of the history? Nobody moves in the line.");
    expect(await within(history).findByText('No turns written down yet.')).toBeInTheDocument();
    expect(calls(fetchMock, 'DELETE', '/api/rotations/7/turns/50')).toHaveLength(1);
  });
});

describe('looking after a rotation', () => {
  test('renaming sends the new name and description, and closes the form', async () => {
    const fetchMock = rotationApi(detail(), (url, opts) => (url === '/api/rotations/7' && opts.method === 'PATCH'
      ? { success: true, rotation: detail({ name: 'Showers', description: 'New words' }) }
      : null));
    render(<RotationsView initialRotationId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change the name or description' }));
    const manage = screen.getByRole('region', { name: 'Look after this rotation' });
    fireEvent.change(within(manage).getByLabelText('Name'), { target: { value: 'Showers' } });
    fireEvent.change(within(manage).getByLabelText('What a turn is'), { target: { value: 'New words' } });
    fireEvent.click(within(manage).getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('heading', { name: 'Showers' })).toBeInTheDocument();
    expect(JSON.parse(calls(fetchMock, 'PATCH', '/api/rotations/7')[0][1].body)).toEqual({ name: 'Showers', description: 'New words' });
    expect(within(manage).queryByLabelText('Name')).not.toBeInTheDocument();
  });

  test('a refused rename keeps the form open', async () => {
    rotationApi(detail(), (url, opts) => (url === '/api/rotations/7' && opts.method === 'PATCH' ? { success: false, error: 'Name taken' } : null));
    render(<RotationsView initialRotationId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change the name or description' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Name taken');
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  test('Cancel closes the rename form', async () => {
    rotationApi();
    render(<RotationsView initialRotationId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change the name or description' }));
    fireEvent.click(within(screen.getByRole('region', { name: 'Look after this rotation' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Change the name or description' })).toBeInTheDocument();
  });

  test('adding a coordinator sends everybody who coordinates it', async () => {
    const fetchMock = rotationApi(detail(), url => (url === '/api/rotations/7/coordinators' ? { success: true, rotation: detail() } : null));
    render(<RotationsView initialRotationId={7} />);
    const picker = await screen.findByLabelText('Add a coordinator');
    await waitFor(() => expect(within(picker).getByRole('option', { name: 'Ann Bell' })).toBeInTheDocument());
    fireEvent.change(picker, { target: { value: '1' } });
    fireEvent.click(within(picker.closest('form')).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(calls(fetchMock, 'PUT', '/api/rotations/7/coordinators')).toHaveLength(1));
    expect(JSON.parse(calls(fetchMock, 'PUT', '/api/rotations/7/coordinators')[0][1].body)).toEqual({ directoryIds: [4, 1] });
  });

  test('with no coordinators, says only whoever holds Rotations can run it', async () => {
    rotationApi(detail({ coordinators: [] }));
    render(<RotationsView initialRotationId={7} />);
    expect(await screen.findByText(/Nobody yet — only whoever holds Rotations can run it/)).toBeInTheDocument();
  });

  test('deleting asks first, then goes back to the list', async () => {
    const fetchMock = rotationApi(detail(), (url, opts) => (url === '/api/rotations/7' && opts.method === 'DELETE' ? { success: true } : null));
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<RotationsView initialRotationId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete it' }));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/^Delete Baby showers, with its line and every turn/));
    expect(await screen.findByRole('list', { name: 'Rotations' })).toBeInTheDocument();
    expect(calls(fetchMock, 'DELETE', '/api/rotations/7')).toHaveLength(1);
  });

  test('saying no to deleting keeps it, and a refused delete says why', async () => {
    const fetchMock = rotationApi(detail(), (url, opts) => (url === '/api/rotations/7' && opts.method === 'DELETE' ? { success: false, error: 'Has history' } : null));
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<RotationsView initialRotationId={7} />);
    const del = await screen.findByRole('button', { name: 'Delete it' });
    fireEvent.click(del);
    expect(calls(fetchMock, 'DELETE', '/api/rotations/7')).toHaveLength(0);
    fireEvent.click(del);
    expect(await screen.findByRole('alert')).toHaveTextContent('Has history');
  });
});
