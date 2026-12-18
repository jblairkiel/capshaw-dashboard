import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { ActionBar, StartForm, Detail } from '../components/workflow/parts';
import { call, API, TONE_BUTTON, OUTCOME_BADGE } from '../components/workflow/api';
import WorkflowDialogButton from '../components/WorkflowDialogButton';

// The pieces a workflow is shown with on the page it belongs to: the action
// buttons, the start form, one request's detail, the shared fetch helper and
// the button that opens the panel in a dialog.

afterEach(() => { vi.unstubAllGlobals(); });

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const CHART = {
  start: 'ask',
  nodes: [
    { id: 'ask',      kind: 'step',    label: 'Ask the elders' },
    { id: 'approved', kind: 'outcome', label: 'Approved', tone: 'good' },
  ],
  edges: [{ from: 'ask', to: 'approved', label: 'Approve' }],
};

// ─── api.js ──────────────────────────────────────────────────────────────────

describe('workflow api', () => {
  test('call sends cookies and hands back the reply', async () => {
    const fetchMock = vi.fn(() => respond({ success: true, id: 4 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(call(`${API}/4`, { method: 'DELETE' })).resolves.toEqual({ success: true, id: 4 });
    expect(fetchMock).toHaveBeenCalledWith('/api/workflows/4', { credentials: 'include', method: 'DELETE' });
  });

  test('call throws the server\'s error, or a plain one for a reply that is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond({ success: false, error: 'Not allowed' })));
    await expect(call(API)).rejects.toThrow('Not allowed');
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('html')) })));
    await expect(call(API)).rejects.toThrow('Something went wrong');
  });

  test('every tone has a button and a badge style', () => {
    expect(Object.keys(TONE_BUTTON)).toEqual(['good', 'bad', 'neutral']);
    expect(Object.keys(OUTCOME_BADGE)).toEqual(['good', 'bad', 'neutral']);
  });
});

// ─── ActionBar ───────────────────────────────────────────────────────────────

describe('ActionBar', () => {
  const ACTIONS = [
    { id: 'approve', label: 'Approve', tone: 'good' },
    { id: 'decline', label: 'Decline', tone: 'bad', requiresNote: true },
  ];

  test('an action without a note goes straight away', () => {
    const onAct = vi.fn(() => Promise.resolve());
    render(<ActionBar actions={ACTIONS} onAct={onAct} busy={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(onAct).toHaveBeenCalledWith('approve', '');
  });

  test('a decline asks for a reason first, and cannot go without one', async () => {
    const onAct = vi.fn(() => Promise.resolve());
    render(<ActionBar actions={ACTIONS} onAct={onAct} busy={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    const box = screen.getByLabelText('Decline — add a note');
    const send = screen.getByRole('button', { name: 'Decline' });
    expect(send).toBeDisabled();
    fireEvent.change(box, { target: { value: '   ' } });
    expect(send).toBeDisabled();
    fireEvent.change(box, { target: { value: 'Already filled' } });
    fireEvent.click(send);
    await waitFor(() => expect(onAct).toHaveBeenCalledWith('decline', 'Already filled'));
    // Back to the buttons once it is done.
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeInTheDocument();
  });

  test('Cancel puts the note away and forgets it', () => {
    render(<ActionBar actions={ACTIONS} onAct={vi.fn()} busy={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'half a thought' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  test('while busy every button waits, and the note button says Saving…', () => {
    const { rerender } = render(<ActionBar actions={ACTIONS} onAct={vi.fn()} busy />);
    for (const b of screen.getAllByRole('button')) expect(b).toBeDisabled();
    rerender(<ActionBar actions={ACTIONS} onAct={vi.fn()} busy={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x' } });
    rerender(<ActionBar actions={ACTIONS} onAct={vi.fn()} busy />);
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
  });
});

// ─── StartForm ───────────────────────────────────────────────────────────────

const ROSTER_SWAP = {
  id: 'roster-swap', title: 'Swap a job', description: 'Ask to trade a job with someone.',
  fields: [
    { key: 'job', label: 'Job', type: 'select', required: true, options: [{ value: 'song', label: 'Song Leader' }, 'Usher'] },
    { key: 'when', label: 'When', type: 'date' },
    { key: 'why', label: 'Why', type: 'textarea', placeholder: 'A sentence is plenty' },
    { key: 'with', label: 'Swap with', placeholder: 'Name' },
    { key: 'room', label: 'Room', type: 'select' },
  ],
  chart: CHART,
};
const FOLLOW_UP = { id: 'follow-up', title: 'Guest follow-up', fields: [{ key: 'guest', label: 'Guest', type: 'select', options: [{ value: '9', label: 'Ann Lee' }] }] };

describe('StartForm', () => {
  test('one workflow shows as a heading; several get a picker', () => {
    const { rerender } = render(<StartForm definitions={[ROSTER_SWAP]} onStarted={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Swap a job' })).toBeInTheDocument();
    expect(screen.getByText('Ask to trade a job with someone.')).toBeInTheDocument();

    rerender(<StartForm definitions={[ROSTER_SWAP, FOLLOW_UP]} onStarted={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByLabelText('Workflow')).toHaveValue('roster-swap');
  });

  test('draws each kind of field and says when a list has nothing in it', () => {
    render(<StartForm definitions={[ROSTER_SWAP]} onStarted={vi.fn()} onCancel={vi.fn()} />);
    const job = screen.getByText('Job').closest('label');
    expect(within(job).getByText('*')).toBeInTheDocument();
    expect(within(job).getAllByRole('option').map(o => o.textContent)).toEqual(['Choose…', 'Song Leader', 'Usher']);
    expect(screen.getByText('When').closest('label').querySelector('input[type="date"]')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('A sentence is plenty').tagName).toBe('TEXTAREA');
    expect(screen.getByPlaceholderText('Name')).toHaveAttribute('type', 'text');
    expect(screen.getByText('Nothing to choose from yet.')).toBeInTheDocument();
    expect(screen.getByText('What happens after I submit?')).toBeInTheDocument();
  });

  test('starts the workflow with what was filled in', async () => {
    const fetchMock = vi.fn(() => respond({ success: true, id: 12 }));
    vi.stubGlobal('fetch', fetchMock);
    const onStarted = vi.fn();
    render(<StartForm definitions={[ROSTER_SWAP]} onStarted={onStarted} onCancel={vi.fn()} />);

    fireEvent.change(screen.getByText('Job').closest('label').querySelector('select'), { target: { value: 'Usher' } });
    fireEvent.change(screen.getByText('When').closest('label').querySelector('input'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByPlaceholderText('A sentence is plenty'), { target: { value: 'Travelling' } });
    fireEvent.change(screen.getByPlaceholderText('Name'), { target: { value: 'Tom Nelson' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start workflow' }));

    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(12));
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/workflows');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({
      definitionId: 'roster-swap',
      data: { job: 'Usher', when: '2026-12-20', why: 'Travelling', with: 'Tom Nelson' },
    });
  });

  test('says "Starting…", then the reason it could not start', async () => {
    let finish;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(r => { finish = r; })));
    const onStarted = vi.fn();
    render(<StartForm definitions={[ROSTER_SWAP]} onStarted={onStarted} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start workflow' }));
    expect(await screen.findByRole('button', { name: 'Starting…' })).toBeDisabled();
    finish({ json: () => Promise.resolve({ success: false, error: 'Job is required' }) });
    expect(await screen.findByText('Job is required')).toBeInTheDocument();
    expect(onStarted).not.toHaveBeenCalled();
  });

  test('picking another workflow starts its form afresh', () => {
    render(<StartForm definitions={[ROSTER_SWAP, FOLLOW_UP]} onStarted={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('Name'), { target: { value: 'Tom' } });
    fireEvent.change(screen.getByLabelText('Workflow'), { target: { value: 'follow-up' } });
    expect(screen.getByRole('option', { name: 'Ann Lee' })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Name')).not.toBeInTheDocument();
    expect(screen.queryByText('What happens after I submit?')).not.toBeInTheDocument();
  });

  test('a field set by where it was started from is shown, not asked', async () => {
    const fetchMock = vi.fn(() => respond({ success: true, id: 3 }));
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = render(<StartForm definitions={[FOLLOW_UP]} prefill={{ guest: '9' }} onStarted={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText('Ann Lee')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start workflow' }));
    await waitFor(() => expect(JSON.parse(fetchMock.mock.calls[0][1].body).data).toEqual({ guest: '9' }));

    // A plain-string option, and a value that is not on the list, show as they are.
    unmount();
    render(<StartForm definitions={[ROSTER_SWAP]} prefill={{ job: 'Usher', with: 'Tom Nelson' }} onStarted={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText('Usher')).toBeInTheDocument();
    expect(screen.getByText('Tom Nelson')).toBeInTheDocument();
  });

  test('Cancel hands back to the page', () => {
    const onCancel = vi.fn();
    render(<StartForm definitions={[ROSTER_SWAP]} onStarted={vi.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });

  test('copes with no workflows at all', () => {
    render(<StartForm definitions={[]} onStarted={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Start workflow' })).toBeInTheDocument();
  });
});

// ─── Detail ──────────────────────────────────────────────────────────────────

const detail = ({ instance, ...over } = {}) => ({
  instance: {
    workflow: 'Swap a job', title: 'Ray swaps Song Leader', status: 'active', stepId: 'ask', stepTitle: 'Waiting on the elders',
    instruction: 'Approve if someone can cover.', outcome: '', outcomeLabel: '', outcomeTone: 'neutral',
    fields: [{ key: 'job', label: 'Job', value: 'Song Leader' }, { key: 'why', label: 'Why', value: '' }],
    ...instance,
  },
  definition: CHART,
  visited: ['ask'],
  events: [
    { id: 1, summary: 'Ray started it', note: '', actor: 'Ray Harris', createdAt: '2026-12-01 15:00:00' },
    { id: 2, summary: 'Elders asked for more', note: 'Who covers?', actor: 'Tom Nelson', createdAt: '2026-12-02 15:00:00' },
  ],
  myTask: null,
  tasks: [],
  ...over,
});

describe('Detail', () => {
  test('shows the request, its fields, the chart and its history', () => {
    const onBack = vi.fn();
    render(<Detail detail={detail()} onAct={vi.fn()} onBack={onBack} busy={false} />);
    expect(screen.getByRole('heading', { name: 'Ray swaps Song Leader' })).toBeInTheDocument();
    expect(screen.getByText('Waiting on the elders')).toBeInTheDocument();
    expect(screen.getByText('Song Leader')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('How this workflow runs')).toBeInTheDocument();
    expect(screen.getByText('“Who covers?”')).toBeInTheDocument();
    expect(screen.getByText(/^Tom Nelson · /)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(onBack).toHaveBeenCalled();
  });

  test('a finished one shows its outcome instead of the step', () => {
    render(<Detail detail={detail({ instance: { status: 'completed', outcome: 'approved', outcomeLabel: 'Approved', outcomeTone: 'good', fields: [] }, definition: null })}
      onAct={vi.fn()} onBack={vi.fn()} busy={false} />);
    expect(screen.getByText('Approved')).toHaveClass('bg-emerald-100');
    expect(screen.queryByText('Waiting on the elders')).not.toBeInTheDocument();
    expect(screen.queryByText('How this workflow runs')).not.toBeInTheDocument();
    expect(screen.queryByText('Job:')).not.toBeInTheDocument();
  });

  test('when it is waiting on you, your actions are there and carry the task', async () => {
    const onAct = vi.fn(() => Promise.resolve());
    render(<Detail detail={detail({ myTask: { id: 55, actions: [{ id: 'approve', label: 'Approve', tone: 'good' }] } })}
      onAct={onAct} onBack={vi.fn()} busy={false} />);
    expect(screen.getByRole('heading', { name: 'Waiting on you' })).toBeInTheDocument();
    expect(screen.getByText('Approve if someone can cover.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(onAct).toHaveBeenCalledWith(55, 'approve', '');
  });

  test('your task without an instruction just shows the buttons', () => {
    render(<Detail detail={detail({ instance: { instruction: '' }, myTask: { id: 55, actions: [] } })}
      onAct={vi.fn()} onBack={vi.fn()} busy={false} />);
    expect(screen.getByRole('heading', { name: 'Waiting on you' })).toBeInTheDocument();
    expect(screen.queryByText('Approve if someone can cover.')).not.toBeInTheDocument();
  });

  test('otherwise says who it is waiting on, by name or by role', () => {
    render(<Detail detail={detail({ tasks: [
      { status: 'pending', assigneeName: 'Tom Nelson' },
      { status: 'pending', assigneeName: '', assigneeRole: 'admin' },
      { status: 'done', assigneeName: 'Jo Harris' },
    ] })} onAct={vi.fn()} onBack={vi.fn()} busy={false} />);
    expect(screen.getByText('Waiting on Tom Nelson, anyone who is admin.')).toBeInTheDocument();
  });

  test('shows a draft it made, marking the gaps', () => {
    render(<Detail detail={detail({ instance: { preview: {
      title: 'Proposed roster', columns: ['Date', 'Song Leader'],
      rows: [['Dec 6', 'Ray Harris'], ['Dec 13', '— nobody free']],
    } } })} onAct={vi.fn()} onBack={vi.fn()} busy={false} />);
    expect(screen.getByRole('heading', { name: /^Proposed roster\s*\(2 rows\)$/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Song Leader' })).toBeInTheDocument();
    expect(screen.getByText('— nobody free')).toHaveClass('text-amber-700');
    expect(screen.getByText('Ray Harris')).toHaveClass('text-church-navy');
  });

  test('a one-row draft with no title is just "Draft"', () => {
    render(<Detail detail={detail({ instance: { preview: { columns: ['A'], rows: [['x']] } } })}
      onAct={vi.fn()} onBack={vi.fn()} busy={false} />);
    expect(screen.getByRole('heading', { name: 'Draft' })).toBeInTheDocument();
  });
});

// ─── WorkflowDialogButton ────────────────────────────────────────────────────

describe('WorkflowDialogButton', () => {
  const MEMBER = { id: 1, role: 'approved' };

  function mockPanel() {
    const fetchMock = vi.fn(url => respond(url.includes('/definitions')
      ? { success: true, definitions: [FOLLOW_UP] }
      : { success: true, instances: [] }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  test('closing the dialog tells the page', async () => {
    mockPanel();
    const onClosed = vi.fn();
    render(<WorkflowDialogButton page="visitors" user={MEMBER} label="Follow up" title="Guest follow-ups" onClosed={onClosed} />);
    fireEvent.click(screen.getByRole('button', { name: 'Follow up' }));
    await screen.findByRole('dialog', { name: 'Guest follow-ups' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  test('closes without complaint when the page did not ask to know', async () => {
    mockPanel();
    render(<WorkflowDialogButton page="visitors" user={MEMBER} label="Follow up" title="Guest follow-ups" />);
    fireEvent.click(screen.getByRole('button', { name: 'Follow up' }));
    await screen.findByRole('dialog');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('a row\'s own button can drop the icon and use its own style', () => {
    mockPanel();
    render(<WorkflowDialogButton page="visitors" user={MEMBER} label="Follow up" title="t" icon={false} className="text-xs link" />);
    const button = screen.getByRole('button', { name: 'Follow up' });
    expect(button).toHaveClass('text-xs', 'link');
    expect(button.querySelector('svg')).toBeNull();
  });

  test('starting for one guest opens straight on the form with that guest filled in', async () => {
    mockPanel();
    render(<WorkflowDialogButton page="visitors" user={MEMBER} label="Follow up" title="Guest follow-ups"
      prefill={{ guest: '9' }} startImmediately />);
    fireEvent.click(screen.getByRole('button', { name: 'Follow up' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Ann Lee')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Start workflow' })).toBeInTheDocument();
  });
});
