// More of the workflow engine, driven by small test-only definitions so each
// corner can be reached on purpose: assignments that resolve to nobody, effects
// that refuse or crash, outcomes nobody declared, a definition that has gone
// away under its instances, and the mail around it all failing.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());
jest.mock('../workflows/definitions', () => {
  const actual = jest.requireActual('../workflows/definitions');
  const extra = new Map();
  return { ...actual, getDefinition: id => extra.get(id) || actual.getDefinition(id), __extra: extra };
});

const db          = require('../db');
const engine      = require('../workflows/engine');
const definitions = require('../workflows/definitions');
const mailer      = require('../mail/mailer');
const notify      = require('../mail/notify');

// ─── Test definitions ────────────────────────────────────────────────────────

const PLAIN = {
  id: 'test-plain',
  title: 'Plain test',
  page: 'office',
  start: 'first',
  fields: [
    { key: 'amount', label: 'Amount' },
    { key: 'kind', label: 'Kind', options: ['a', { value: 'b', label: 'Bee' }] },
    { key: 'targetUserId', label: 'Target' },
  ],
  steps: {
    first: {
      title: 'First look',
      instruction: 'Have a look',
      assign: { userField: 'targetUserId' },
      actions: [
        { id: 'go', label: 'Go', to: data => (Number(data.amount) > 10 ? 'second' : 'done'), possibleTo: ['second', 'done'] },
        { id: 'refuse', label: 'Refuse', to: 'done', effect: () => ({ error: 'Not today' }) },
        { id: 'crash', label: 'Crash', to: 'done', effect: () => { throw new Error('kaboom'); } },
        { id: 'quiet', label: 'Quiet', to: 'done', effect: () => undefined },
        { id: 'odd', label: 'Odd end', to: 'never-declared', tone: 'negative', requiresNote: true, notePrompt: 'Why?' },
        { id: 'branch', label: 'Branch', to: () => 'done' },
      ],
    },
    second: {
      // No title, on purpose: the event summary falls back to the step id.
      assign: { personField: 'personId' },
      actions: [{ id: 'ok', label: 'OK', to: 'done' }],
    },
  },
  outcomes: { done: { label: 'Done' } },
};

const RESTRICTED = {
  id: 'test-restricted',
  title: 'Restricted test',
  description: 'Only for those in it',
  page: 'office',
  start: 'only',
  startRole: 'admin',
  visibility: 'restricted',
  titleFor: data => `Restricted for ${data.who || 'nobody'}`,
  fields: [{ key: 'who', label: 'Who', required: true }],
  onStart: data => (data.who === 'blocked' ? { error: 'That person is blocked' } : undefined),
  preview: () => { throw new Error('no preview today'); },
  steps: {
    only: { title: 'Only', assignLabel: 'An admin', assign: { role: 'admin' }, actions: [{ id: 'close', label: 'Close', to: 'closed' }] },
  },
  outcomes: { closed: { label: 'Closed', tone: 'positive' } },
};

const BROKEN_START = {
  id: 'test-broken',
  title: 'Broken',
  page: 'office',
  start: 'missing',
  steps: { other: { title: 'Other', actions: [{ id: 'x', label: 'X', to: 'end' }] } },
};

for (const def of [PLAIN, RESTRICTED, BROKEN_START]) definitions.__extra.set(def.id, def);

// ─── Cast ────────────────────────────────────────────────────────────────────

let ADMIN, MEMBER, OTHER, PENDING, RAY;

function addUser(name, role, directoryId = null) {
  const { lastInsertRowid: id } = db.prepare(
    'INSERT INTO users (provider, provider_id, email, name, role, directory_id) VALUES (?,?,?,?,?,?)'
  ).run('google', `${name}-id`, `${name}@example.com`, name, role, directoryId);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

const pending = id => db.prepare("SELECT * FROM workflow_tasks WHERE instance_id = ? AND status = 'pending'").all(id);
const instanceRow = id => db.prepare('SELECT * FROM workflow_instances WHERE id = ?').get(id);
const events = id => db.prepare('SELECT * FROM workflow_events WHERE instance_id = ? ORDER BY id').all(id);

let drainSpy, errorSpy;

beforeEach(() => {
  for (const t of ['workflow_participants', 'workflow_events', 'workflow_tasks', 'workflow_instances',
                   'user_areas', 'users', 'directory']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  const ray = db.prepare('INSERT INTO directory (name) VALUES (?)').run('Ray Harris').lastInsertRowid;
  RAY     = db.prepare('SELECT * FROM directory WHERE id = ?').get(ray);
  ADMIN   = addUser('Ada', 'admin');
  MEMBER  = addUser('Mel', 'approved', RAY.id);
  OTHER   = addUser('Oto', 'approved');
  PENDING = addUser('Pat', 'pending');

  drainSpy = jest.spyOn(mailer, 'drainOutbox').mockResolvedValue({ sent: 0, failed: 0 });
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

function startPlain(data = {}, user = MEMBER) {
  return engine.start({ definitionId: 'test-plain', data: { targetUserId: String(OTHER.id), ...data }, user });
}

// ─── Small helpers ───────────────────────────────────────────────────────────

describe('parseData', () => {
  test('anything but a plain object reads as empty', () => {
    expect(engine.parseData(null)).toEqual({});
    expect(engine.parseData('')).toEqual({});
    expect(engine.parseData('not json')).toEqual({});
    expect(engine.parseData('[1,2]')).toEqual({});
    expect(engine.parseData('null')).toEqual({});
    expect(engine.parseData('{"a":1}')).toEqual({ a: 1 });
  });
});

describe('resolveAssignee', () => {
  const inst = (data = {}, created_by) => ({ id: 1, data, created_by });

  test('no assignment, or one of a kind it does not know, is nobody', () => {
    expect(engine.resolveAssignee(null, inst())).toEqual({ assigneeUserId: null, assigneeRole: '' });
    expect(engine.resolveAssignee({ somethingElse: true }, inst())).toEqual({ assigneeUserId: null, assigneeRole: '' });
  });

  test('the creator, when nobody created it, is nobody', () => {
    expect(engine.resolveAssignee({ creator: true }, inst({}, undefined))).toEqual({ assigneeUserId: null, assigneeRole: '' });
    expect(engine.resolveAssignee({ creator: true }, inst({}, 7))).toEqual({ assigneeUserId: 7, assigneeRole: '' });
  });

  test('a user field must hold a positive whole number', () => {
    const a = { userField: 'u' };
    expect(engine.resolveAssignee(a, inst({ u: '5' })).assigneeUserId).toBe(5);
    expect(engine.resolveAssignee(a, inst({ u: '0' })).assigneeUserId).toBeNull();
    expect(engine.resolveAssignee(a, inst({ u: 'abc' })).assigneeUserId).toBeNull();
    expect(engine.resolveAssignee(a, inst({ u: '2.5' })).assigneeUserId).toBeNull();
  });

  test('a person field maps to their linked login, or to nobody', () => {
    const a = { personField: 'p' };
    expect(engine.resolveAssignee(a, inst({ p: String(RAY.id) })).assigneeUserId).toBe(MEMBER.id);
    expect(engine.resolveAssignee(a, inst({ p: '999999' })).assigneeUserId).toBeNull();
    expect(engine.resolveAssignee(a, inst({ p: '-3' })).assigneeUserId).toBeNull();
    expect(engine.resolveAssignee(a, inst({})).assigneeUserId).toBeNull();
  });
});

describe('validateFields', () => {
  test('a definition with no fields keeps nothing', () => {
    expect(engine.validateFields({}, { a: 1 })).toEqual({ data: {} });
  });

  test('no data at all reads every field as blank', () => {
    expect(engine.validateFields(PLAIN, null)).toEqual({ data: { amount: '', kind: '', targetUserId: '' } });
  });

  test('options may be plain values or objects with a value', () => {
    expect(engine.validateFields(PLAIN, { kind: 'a' }).data.kind).toBe('a');
    expect(engine.validateFields(PLAIN, { kind: 'b' }).data.kind).toBe('b');
    expect(engine.validateFields(PLAIN, { kind: 'Bee' })).toEqual({ error: 'Kind is not one of the allowed values' });
  });
});

describe('canActOnTask and canViewInstance', () => {
  test('a pending task with neither a person nor a role is nobody\'s', () => {
    expect(engine.canActOnTask(ADMIN, { status: 'pending', assignee_user_id: null, assignee_role: '' })).toBe(false);
  });

  test('nobody signed in sees nothing', () => {
    expect(engine.canViewInstance(null, { id: 1 }, PLAIN)).toBe(false);
  });
});

// ─── Starting ────────────────────────────────────────────────────────────────

describe('start', () => {
  test('a workflow that asks for a higher role refuses a member', () => {
    expect(engine.start({ definitionId: 'test-restricted', data: { who: 'x' }, user: MEMBER }))
      .toEqual({ error: 'You do not have permission to start this workflow', status: 403 });
  });

  test('onStart may refuse; its message comes back as a 400', () => {
    expect(engine.start({ definitionId: 'test-restricted', data: { who: 'blocked' }, user: ADMIN }))
      .toEqual({ error: 'That person is blocked', status: 400 });
  });

  test('onStart returning nothing keeps the data as entered, and titleFor names it', () => {
    const { id } = engine.start({ definitionId: 'test-restricted', data: { who: 'Jo' }, user: ADMIN });
    expect(instanceRow(id)).toMatchObject({ title: 'Restricted for Jo', step_id: 'only' });
    expect(JSON.parse(instanceRow(id).data)).toEqual({ who: 'Jo' });
  });

  test('without titleFor the definition\'s own title is used', () => {
    const { id } = startPlain();
    expect(instanceRow(id).title).toBe('Plain test');
    expect(pending(id)[0]).toMatchObject({ assignee_user_id: OTHER.id, assignee_role: '' });
  });

  test('a user field that names nobody falls back to the admins', () => {
    const { id } = startPlain({ targetUserId: '' });
    expect(pending(id)[0]).toMatchObject({ assignee_user_id: null, assignee_role: 'admin' });
  });

  test('a definition whose start step does not exist throws and leaves nothing behind', () => {
    expect(() => engine.start({ definitionId: 'test-broken', data: {}, user: MEMBER }))
      .toThrow('Workflow "test-broken" has no step "missing"');
    expect(db.prepare('SELECT COUNT(*) AS n FROM workflow_instances').get().n).toBe(0);
  });

  test('a mail drain that fails is logged, not thrown', async () => {
    drainSpy.mockRejectedValue(new Error('smtp down'));
    const { id } = startPlain();
    expect(id).toBeGreaterThan(0);
    await new Promise(r => setImmediate(r));
    expect(errorSpy).toHaveBeenCalledWith('[mail] drain failed:', 'smtp down');
  });

  test('an assignment email that cannot be queued is logged and the step still opens', () => {
    jest.spyOn(notify, 'taskAssigned').mockImplementation(() => { throw new Error('no template'); });
    const { id } = startPlain();
    expect(pending(id)).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledWith('[workflows] could not queue assignment email:', 'no template');
  });
});

// ─── Acting ──────────────────────────────────────────────────────────────────

describe('act', () => {
  test('a task that does not exist is a 404', () => {
    expect(engine.act({ taskId: 999999, actionId: 'go', user: OTHER })).toEqual({ error: 'Task not found', status: 404 });
  });

  test('a task whose workflow has gone away is a 404', () => {
    const { id } = startPlain();
    db.prepare("UPDATE workflow_instances SET definition_id = 'gone' WHERE id = ?").run(id);
    expect(engine.act({ taskId: pending(id)[0].id, actionId: 'go', user: OTHER }))
      .toEqual({ error: 'Unknown workflow', status: 404 });
  });

  test('an effect that refuses is a 400 and nothing moves', () => {
    const { id } = startPlain();
    const task = pending(id)[0];
    expect(engine.act({ taskId: task.id, actionId: 'refuse', user: OTHER })).toEqual({ error: 'Not today', status: 400 });
    expect(pending(id)).toHaveLength(1);
  });

  test('an effect that crashes is thrown, not dressed up as the user\'s fault', () => {
    const { id } = startPlain();
    expect(() => engine.act({ taskId: pending(id)[0].id, actionId: 'crash', user: OTHER })).toThrow('kaboom');
    expect(pending(id)).toHaveLength(1);
  });

  test('an effect that returns nothing changes no data and the workflow finishes', () => {
    const { id } = startPlain({ amount: '3' });
    expect(engine.act({ taskId: pending(id)[0].id, actionId: 'quiet', user: OTHER })).toEqual({ id });
    expect(instanceRow(id)).toMatchObject({ status: 'completed', outcome: 'done' });
    expect(JSON.parse(instanceRow(id).data).amount).toBe('3');
  });

  test('a computed target routes to a step; a step with no title is summarised by its id', () => {
    const { id } = startPlain({ amount: '50', personId: undefined });
    engine.act({ taskId: pending(id)[0].id, actionId: 'go', user: OTHER });
    expect(instanceRow(id).step_id).toBe('second');
    // No personId: falls back to the admins.
    expect(pending(id)[0]).toMatchObject({ assignee_role: 'admin', assignee_user_id: null });

    engine.act({ taskId: pending(id)[0].id, actionId: 'ok', user: ADMIN });
    expect(events(id).map(e => e.summary)).toEqual(['Started', 'First look: Go', 'second: OK', 'Done']);
  });

  test('an outcome nobody declared is still a finish, summarised by its id', () => {
    const { id } = startPlain();
    expect(engine.act({ taskId: pending(id)[0].id, actionId: 'odd', note: '  because  ', user: OTHER })).toEqual({ id });
    expect(instanceRow(id)).toMatchObject({ status: 'completed', outcome: 'never-declared' });
    const last = events(id).at(-1);
    expect(last).toMatchObject({ action: 'completed', summary: 'never-declared', actor_user_id: OTHER.id });
    expect(events(id).find(e => e.action === 'odd').note).toBe('because');
  });

  test('a completion email that cannot be queued is logged and the workflow still finishes', () => {
    jest.spyOn(notify, 'workflowCompleted').mockImplementation(() => { throw new Error('no template'); });
    const { id } = startPlain();
    engine.act({ taskId: pending(id)[0].id, actionId: 'branch', user: OTHER });
    expect(instanceRow(id).status).toBe('completed');
    expect(errorSpy).toHaveBeenCalledWith('[workflows] could not queue completion email:', 'no template');
  });
});

// ─── Reading ─────────────────────────────────────────────────────────────────

describe('inbox', () => {
  test('nobody signed in has nothing waiting', () => {
    expect(engine.inbox(null)).toEqual([]);
  });

  test('a task fills its defaults from the step and action', () => {
    startPlain();
    const [item] = engine.inbox(OTHER);
    expect(item).toMatchObject({
      workflow: 'Plain test', page: 'office', stepTitle: 'First look', instruction: 'Have a look', context: null,
    });
    expect(item.actions.find(a => a.id === 'go')).toEqual({ id: 'go', label: 'Go', tone: 'neutral', requiresNote: false, notePrompt: '' });
    expect(item.actions.find(a => a.id === 'odd')).toEqual({ id: 'odd', label: 'Odd end', tone: 'negative', requiresNote: true, notePrompt: 'Why?' });
  });

  test('a task whose workflow has gone away still lists, by its ids', () => {
    const { id } = startPlain();
    db.prepare("UPDATE workflow_instances SET definition_id = 'gone' WHERE id = ?").run(id);
    expect(engine.inbox(OTHER)).toEqual([expect.objectContaining({
      definitionId: 'gone', workflow: 'gone', page: '', stepTitle: 'first', instruction: '', actions: [], context: null,
    })]);
  });

  test("an admin's role tasks for workflows that have gone away are kept", () => {
    const { id } = startPlain({ targetUserId: '' });
    db.prepare("UPDATE workflow_instances SET definition_id = 'gone' WHERE id = ?").run(id);
    expect(engine.inbox(ADMIN).map(t => t.instanceId)).toEqual([id]);
  });
});

describe('list', () => {
  test('the defaults are my active instances', () => {
    const { id } = startPlain();
    expect(engine.list(MEMBER).map(r => r.id)).toEqual([id]);
  });

  test('status "any" includes finished ones; a page filter narrows them', () => {
    const { id: done } = startPlain();
    engine.act({ taskId: pending(done)[0].id, actionId: 'quiet', user: OTHER });
    const { id: open } = startPlain();

    expect(engine.list(MEMBER).map(r => r.id)).toEqual([open]);
    expect(engine.list(MEMBER, { status: 'any' }).map(r => r.id).sort()).toEqual([done, open].sort());
    expect(engine.list(MEMBER, { status: 'any', page: 'office' })).toHaveLength(2);
    expect(engine.list(MEMBER, { status: 'any', page: 'elsewhere' })).toEqual([]);
    expect(engine.list(ADMIN, { scope: 'all', status: 'any' })).toHaveLength(2);
  });

  test('an admin sees a role task on a workflow that has gone away, with no actions', () => {
    const { id } = startPlain({ targetUserId: '' });
    db.prepare("UPDATE workflow_instances SET definition_id = 'gone' WHERE id = ?").run(id);
    const [row] = engine.list(ADMIN, { scope: 'all' });
    expect(row).toMatchObject({ id, workflow: 'gone', page: '', stepTitle: '', outcomeLabel: '', outcomeTone: 'neutral', myActions: [] });
  });

  test('a restricted workflow is hidden from a member not in it, even with a matching role task', () => {
    engine.start({ definitionId: 'test-restricted', data: { who: 'x' }, user: ADMIN });
    // A role task for 'approved' would otherwise make it visible.
    db.prepare("UPDATE workflow_tasks SET assignee_role = 'approved'").run();
    expect(engine.list(OTHER)).toEqual([]);
  });
});

describe('detail', () => {
  test('a preview that throws is logged and shown as none', () => {
    const { id } = engine.start({ definitionId: 'test-restricted', data: { who: 'Jo' }, user: ADMIN });
    const out = engine.detail(id, ADMIN);
    expect(out.instance.preview).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith('[workflows] test-restricted preview failed:', 'no preview today');
    expect(out.instance.fields).toEqual([{ key: 'who', label: 'Who', value: 'Jo' }]);
    expect(out.definition).toMatchObject({ description: 'Only for those in it' });
  });

  test('a missing field value reads blank and an event with no actor is the System', () => {
    const { id } = startPlain();
    db.prepare("UPDATE workflow_instances SET data = '{}' WHERE id = ?").run(id);
    db.prepare("UPDATE workflow_events SET actor_user_id = NULL WHERE instance_id = ?").run(id);
    const out = engine.detail(id, OTHER);
    expect(out.instance.fields.map(f => f.value)).toEqual(['', '', '']);
    expect(out.events.every(e => e.actor === 'System')).toBe(true);
    expect(out.tasks[0]).toMatchObject({ assigneeName: 'Oto', completedBy: '' });
    expect(out.myTask.actions.find(a => a.id === 'go')).toMatchObject({ tone: 'neutral', notePrompt: '' });
  });

  test('a workflow that has gone away is shown without its definition', () => {
    const { id } = startPlain({ targetUserId: '' });
    db.prepare("UPDATE workflow_instances SET definition_id = 'gone' WHERE id = ?").run(id);
    const out = engine.detail(id, ADMIN);
    expect(out.definition).toBeNull();
    expect(out.instance).toMatchObject({ fields: [], instruction: '', preview: null, workflow: 'gone' });
    expect(out.myTask).toEqual({ id: expect.any(Number), stepId: 'first', actions: [] });
  });

  test('a restricted workflow is closed to a member not in it', () => {
    const { id } = engine.start({ definitionId: 'test-restricted', data: { who: 'x' }, user: ADMIN });
    expect(engine.detail(id, OTHER)).toEqual({ error: 'You do not have access to this workflow', status: 403 });
  });
});

describe('describe', () => {
  test('labels, tones and conditional targets fall back sensibly', () => {
    const out = engine.describe({
      id: 'd', title: 'D', start: 's',
      steps: {
        s: { title: 'S', actions: [{ id: 'a', label: 'A', to: () => 'x' }, { id: 'b', label: 'B', to: 'o' }] },
        t: { title: 'T', assignLabel: 'The clerk', actions: [] },
      },
      outcomes: { o: { label: 'O' } },
    });
    expect(out.description).toBe('');
    expect(out.nodes).toEqual([
      { id: 's', kind: 'step', label: 'S', assignee: '' },
      { id: 't', kind: 'step', label: 'T', assignee: 'The clerk' },
      { id: 'o', kind: 'outcome', label: 'O', tone: 'neutral' },
    ]);
    expect(out.edges).toEqual([{ from: 's', to: 'o', label: 'B' }]);
  });

  test('a definition with no outcomes lists only its steps', () => {
    const out = engine.describe({ id: 'e', title: 'E', start: 's', steps: { s: { title: 'S', assign: { role: 'admin' }, actions: [] } } });
    expect(out.nodes).toEqual([{ id: 's', kind: 'step', label: 'S', assignee: 'Any admin' }]);
  });
});
