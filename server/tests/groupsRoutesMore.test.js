// More of /api/groups: the refusals and 404s around groups, the roll and
// meetings, who is told when a group stops or goes, a meeting with no date,
// answering when answers are off, and the sign-up list's corner cases.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const router  = require('../routes/groups');
const groups  = require('../lib/churchGroups');
const notices = require('../mail/notices');
const notify  = require('../mail/notify');
const keeping = require('../lib/recordKeeping');
const notifications = require('../lib/notifications');

function buildApp(user = null) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/groups', router);
  return app;
}
const as = user => request(buildApp(user));

const addPerson = (name, email = '') => db.prepare('INSERT INTO directory (name, email) VALUES (?, ?)').run(name, email).lastInsertRowid;
let accounts = 0;
function addAccount(name, { role = 'approved', directoryId = null, areas = [], email } = {}) {
  accounts += 1;
  const id = db.prepare("INSERT INTO users (provider, provider_id, email, name, role, directory_id) VALUES ('local', ?, ?, ?, ?, ?)")
    .run(`acct-${accounts}`, email === undefined ? `${name.toLowerCase().replace(/\W/g, '')}@example.com` : email, name, role, directoryId).lastInsertRowid;
  for (const area of areas) db.prepare('INSERT INTO user_areas (user_id, area) VALUES (?, ?)').run(id, area);
  return { id, name, role, directory_id: directoryId, areas };
}
const lastLog = () => db.prepare('SELECT summary FROM action_log ORDER BY id DESC').get()?.summary;
const bell = (userId, kind) => notifications.listFor(userId).filter(n => !kind || n.kind === kind);

let manager, leader, member, outsider, group, leaderPerson, memberPerson;

beforeEach(() => {
  for (const table of [
    'event_comments', 'notifications', 'group_event_signups', 'group_event_signup_items',
    'group_event_rsvps', 'group_events', 'church_group_members', 'church_groups',
    'mail_group_members', 'mail_outbox', 'user_areas', 'users', 'directory', 'action_log',
  ]) db.prepare(`DELETE FROM "${table}"`).run();
  db.prepare("DELETE FROM mail_groups WHERE key NOT IN ('announcements')").run();
  jest.spyOn(keeping, 'churchToday').mockReturnValue('2026-10-01');
  jest.spyOn(notices, 'churchGroups');

  group = groups.createGroup({ name: 'North Harvest', meets: 'Second Sunday' }).group;
  leaderPerson = addPerson('Lee Leader', 'lee@example.com');
  memberPerson = addPerson('Jo Member', 'jo@example.com');
  groups.addMember(group.id, { directoryId: leaderPerson, role: 'leader' });
  groups.addMember(group.id, { directoryId: memberPerson, role: 'member' });
  manager  = addAccount('Mo Manager', { areas: ['church-groups'] });
  leader   = addAccount('Lee Leader', { directoryId: leaderPerson });
  member   = addAccount('Jo Member', { directoryId: memberPerson });
  outsider = addAccount('Al Outsider', { directoryId: addPerson('Al Outsider') });
});
afterEach(() => jest.restoreAllMocks());

const url = (rest = '') => `/api/groups/${group.id}${rest}`;
async function meeting(body = {}, { publish = true } = {}) {
  const res = await as(leader).post(url('/events')).send({ title: 'Fellowship meal', date: '2026-10-11', ...body });
  if (publish) await as(leader).post(url(`/events/${res.body.event.id}/publish`));
  return res.body.event;
}

describe('groups', () => {
  test('a group that is not there is a 404, by id or key', async () => {
    expect((await as(member).get('/api/groups/99999')).status).toBe(404);
    expect((await as(member).get('/api/groups/no-such-key')).body.error).toBe('No such group');
  });

  test('a group can be read by its key', async () => {
    const res = await as(member).get('/api/groups/north-harvest');
    expect(res.status).toBe(200);
    expect(res.body.perms).toMatchObject({ belongs: true, leads: false, canSeeRoll: true });
    expect(res.body.candidates).toEqual([]);
  });

  test('creating one with only a name fills the rest in blank; a bad one is a 400', async () => {
    const res = await as(manager).post('/api/groups').send({ name: 'South' });
    expect(res.body.group).toMatchObject({ description: '', meets: '', location: '', email: '' });
    const bad = await as(manager).post('/api/groups').send({ name: '' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('A name is required');
  });

  test('a generated group that meets says when, and a re-run reports what it skipped', async () => {
    const p = addPerson('New Person');
    const acct = addAccount('New Person', { directoryId: p });
    const res = await as(manager).post('/api/groups/generate').send({ count: 1, prefix: 'Team', meets: 'Fridays', assignMembers: true });
    expect(res.status).toBe(200);
    expect(bell(acct.id, 'group-membership')[0]).toMatchObject({ title: 'You are in Team 1', body: 'Team 1 meets Fridays.' });
    expect(lastLog()).toBe('Generated 1 church group(s), placing 2 people');   // the new person and Al, on no roll yet
    await as(manager).post('/api/groups/generate').send({ count: 1, prefix: 'Team' });
    expect(lastLog()).toBe('Generated 0 church group(s), skipping 1 that already existed');
  });
});

describe('editing a group', () => {
  test('somebody who does not lead it cannot edit it', async () => {
    const res = await as(member).put(url()).send({ meets: 'Mondays' });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("Only North Harvest's leaders can edit it.");
  });

  test('a leader changes the details but not the name or whether it meets', async () => {
    const res = await as(leader).put(url()).send({ meets: 'Mondays', name: 'Renamed', active: false });
    expect(res.status).toBe(200);
    expect(res.body.group).toMatchObject({ meets: 'Mondays', name: 'North Harvest', active: true });
    expect(notices.churchGroups).not.toHaveBeenCalled();
  });

  test('the manager blanking the name is a 400', async () => {
    const res = await as(manager).put(url()).send({ name: ' ' });
    expect(res.status).toBe(400);
  });

  test('retiring a group tells its roll it has stopped meeting', async () => {
    const res = await as(manager).put(url()).send({ active: false });
    expect(res.body.group.active).toBe(false);
    const [people, notice, ref] = notices.churchGroups.mock.calls[0];
    expect(people.map(p => p.directoryId).sort()).toEqual([leaderPerson, memberPerson].sort());
    expect(notice.subject).toBe('North Harvest has stopped meeting');
    expect(ref).toBe(`${group.id}:retired`);
  });
});

describe('deleting a group', () => {
  test('only the manager may; an active group\'s roll is told', async () => {
    expect((await as(leader).delete(url())).status).toBe(403);
    const res = await as(manager).delete(url());
    expect(res.status).toBe(200);
    expect(notices.churchGroups.mock.calls[0][1].subject).toBe('North Harvest has been taken down');
    expect(lastLog()).toBe('Deleted the North Harvest church group and its meetings');
    expect(groups.getGroup(group.id)).toBeNull();
  });

  test('a retired group is deleted without telling anybody', async () => {
    groups.updateGroup(group.id, { active: false });
    await as(manager).delete(url());
    expect(notices.churchGroups).not.toHaveBeenCalled();
  });

  test('a delete that fails underneath is a 400', async () => {
    jest.spyOn(groups, 'deleteGroup').mockReturnValue({ error: 'Locked' });
    const res = await as(manager).delete(url());
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Locked');
  });
});

describe('the roll', () => {
  test('a person added with no role is a member; somebody with no account is told nothing', async () => {
    const p = addPerson('Sam New');
    const res = await as(leader).post(url('/members')).send({ directoryId: p });
    expect(res.body.members.find(m => m.name === 'Sam New').role).toBe('member');
    expect(lastLog()).toBe('Added Sam New to North Harvest as Member');
    expect(db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'group-membership'").get().n).toBe(0);
  });

  test('somebody with an account hears when the group meets; a group with no meeting time says nothing more', async () => {
    const p = addPerson('Kim Acct');
    const kim = addAccount('Kim Acct', { directoryId: p });
    await as(leader).post(url('/members')).send({ directoryId: p });
    expect(bell(kim.id, 'group-membership')[0]).toMatchObject({ title: 'You are in North Harvest', body: 'North Harvest meets Second Sunday.' });
    groups.updateGroup(group.id, { meets: '' });
    const q = addPerson('Pat Acct');
    const pat = addAccount('Pat Acct', { directoryId: q });
    await as(leader).post(url('/members')).send({ directoryId: q });
    expect(bell(pat.id, 'group-membership')[0].body).toBe('');
  });

  test('adding somebody twice, or nobody, is a 400', async () => {
    expect((await as(leader).post(url('/members')).send({ directoryId: memberPerson })).body.error).toBe('Jo Member is already in this group');
    expect((await as(leader).post(url('/members')).send({})).status).toBe(400);
  });

  test('a leader cannot make somebody a leader by changing their role; a bad role or member is a 400', async () => {
    const row = groups.membersOf(group.id).find(m => m.directoryId === memberPerson);
    expect((await as(leader).patch(url(`/members/${row.id}`)).send({ role: 'leader' })).status).toBe(403);
    expect((await as(leader).patch(url(`/members/${row.id}`)).send({ role: 'captain' })).status).toBe(400);
    expect((await as(leader).patch(url('/members/99999')).send({ role: 'host' })).status).toBe(400);
  });

  test('making somebody a host tells nobody; making a person with no account a leader tells nobody either', async () => {
    const row = groups.membersOf(group.id).find(m => m.directoryId === memberPerson);
    const res = await as(leader).patch(url(`/members/${row.id}`)).send({ role: 'host' });
    expect(res.status).toBe(200);
    expect(lastLog()).toBe('Jo Member is now Host of North Harvest');
    expect(bell(member.id)).toEqual([]);
    const p = addPerson('No Account');
    groups.addMember(group.id, { directoryId: p });
    const other = groups.membersOf(group.id).find(m => m.directoryId === p);
    expect((await as(manager).patch(url(`/members/${other.id}`)).send({ role: 'co-leader' })).status).toBe(200);
  });

  test('removing somebody not on the roll is a 404; removing a member tells them', async () => {
    expect((await as(leader).delete(url('/members/99999'))).status).toBe(404);
    const row = groups.membersOf(group.id).find(m => m.directoryId === memberPerson);
    await as(leader).delete(url(`/members/${row.id}`));
    expect(notices.churchGroups.mock.calls[0][1].subject).toBe('You are no longer in North Harvest');
  });

  test('the manager puts the mailing list back in step; nobody else may', async () => {
    expect((await as(leader).post(url('/sync-mail'))).status).toBe(403);
    const res = await as(manager).post(url('/sync-mail'));
    expect(res.status).toBe(200);
    expect(res.body.synced).toBe(2);
    expect(lastLog()).toBe("Put North Harvest's mailing list back in step with its roll (2 on it)");
  });

  test('the leader sees who could be added', async () => {
    const res = await as(leader).get(url());
    expect(res.body.candidates.map(c => c.name)).toEqual(['Al Outsider']);
  });
});

describe('meetings', () => {
  test('a meeting needs a title, on posting and on changing', async () => {
    expect((await as(leader).post(url('/events')).send({ title: '  ' })).body.error).toBe('A title is required');
    const event = await meeting({}, { publish: false });
    expect((await as(leader).put(url(`/events/${event.id}`)).send({ title: '' })).status).toBe(400);
  });

  test('a meeting with no body at all is refused, not a crash', async () => {
    const bare = express();
    bare.use((req, _res, next) => { req.user = leader; next(); });
    bare.use('/api/groups', router);
    const res = await request(bare).post(url('/events'));
    expect(res.status).toBe(400);
  });

  test('the full set of details, with sign-up items, is saved; answers can be turned off', async () => {
    const event = await meeting({
      description: ' Bring a chair ', time: '17:00', endTime: '19:00', location: 'Hall', hostName: 'Lee',
      rsvpEnabled: false, rsvpDeadline: '2026-10-10', capacity: 5000, signupEnabled: true, signupTitle: '',
      signupItems: [{ label: 'Bread' }, { label: '' }],
    }, { publish: false });
    expect(event).toMatchObject({ description: 'Bring a chair', rsvpEnabled: false, capacity: 999, signupTitle: 'What to bring' });
    expect(event.signups.map(s => s.label)).toEqual(['Bread']);
  });

  test('a meeting that is not there, or is another group\'s, is a 404', async () => {
    expect((await as(member).get(url('/events/99999'))).status).toBe(404);
    const other = groups.createGroup({ name: 'Other' }).group;
    const ev = await meeting();
    expect((await as(manager).get(`/api/groups/${other.id}/events/${ev.id}`)).status).toBe(404);
  });

  test('a draft is a 404 to a member and readable by the leader', async () => {
    const ev = await meeting({}, { publish: false });
    expect((await as(member).get(url(`/events/${ev.id}`))).status).toBe(404);
    expect((await as(leader).get(url(`/events/${ev.id}`))).body.event.canManage).toBe(true);
  });

  test('somebody outside the group cannot read a meeting', async () => {
    const ev = await meeting();
    const res = await as(outsider).get(url(`/events/${ev.id}`));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('You are not in North Harvest.');
  });

  test('changing a draft tells nobody, and can replace its sign-up items', async () => {
    const ev = await meeting({}, { publish: false });
    const spy = jest.spyOn(notify, 'groupEventChanged');
    const res = await as(leader).put(url(`/events/${ev.id}`)).send({ location: 'Park', signupItems: [{ label: 'Ice' }] });
    expect(res.body.event.location).toBe('Park');
    expect(res.body.event.signups.map(s => s.label)).toEqual(['Ice']);
    expect(spy).not.toHaveBeenCalled();
  });

  test('cancelling a posted meeting with no date says the meeting is off, with no "on"', async () => {
    const ev = await meeting({ date: '' });
    await as(leader).post(url(`/events/${ev.id}/cancel`));
    expect(bell(member.id, 'group-event-cancelled')[0].body).toBe("North Harvest's meeting is off.");
  });

  test('deleting a posted meeting still to come tells the roll; one in the past, or a draft, does not', async () => {
    const soon = await meeting({ date: '2026-10-11' });
    await as(leader).delete(url(`/events/${soon.id}`));
    expect(bell(member.id, 'group-event-cancelled')[0].body).toBe("North Harvest's meeting on 2026-10-11 is off.");

    db.prepare('DELETE FROM notifications').run();
    const undated = await meeting({ date: '' });
    await as(leader).delete(url(`/events/${undated.id}`));
    expect(bell(member.id, 'group-event-cancelled')[0].body).toBe("North Harvest's meeting is off.");

    db.prepare('DELETE FROM notifications').run();
    const past = await meeting({ date: '2026-09-01' });
    await as(leader).delete(url(`/events/${past.id}`));
    const draft = await meeting({}, { publish: false });
    await as(leader).delete(url(`/events/${draft.id}`));
    expect(bell(member.id, 'group-event-cancelled')).toEqual([]);
    expect(lastLog()).toBe(`Deleted "Fellowship meal" from North Harvest`);
  });

  test('a head count on a meeting with no date is refused as not happened yet', async () => {
    const ev = await meeting({ date: '' });
    const res = await as(leader).put(url(`/events/${ev.id}/head-count`)).send({ count: 4 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('The meeting has not happened yet');
  });
});

describe('answering', () => {
  test('a meeting not asking for answers refuses one; so does a draft, even for its leader', async () => {
    const off = await meeting({ rsvpEnabled: false });
    expect((await as(member).post(url(`/events/${off.id}/rsvp`)).send({ response: 'yes' })).body.error).toBe('This meeting is not asking for answers');
    const draft = await meeting({}, { publish: false });
    expect((await as(leader).post(url(`/events/${draft.id}/rsvp`)).send({ response: 'yes' })).body.error).toBe('That meeting is not open for answers');
  });

  test('the leaders hear how many others somebody brings: one "other", two "others"', async () => {
    const ev = await meeting();
    await as(member).post(url(`/events/${ev.id}/rsvp`)).send({ response: 'yes', guests: 1 });
    expect(bell(leader.id, 'group-event-rsvp')[0]).toMatchObject({ title: 'Jo Member said yes to "Fellowship meal"', body: 'Bringing 1 other.' });
    const p = addPerson('Kim');
    groups.addMember(group.id, { directoryId: p });
    const kim = addAccount('Kim', { directoryId: p });
    await as(kim).post(url(`/events/${ev.id}/rsvp`)).send({ response: 'yes', guests: 2 });
    expect(bell(leader.id, 'group-event-rsvp').map(n => n.body)).toContain('Bringing 2 others.');
  });
});

describe('the sign-up list', () => {
  let ev, items;
  beforeEach(async () => {
    ev = await meeting({ signupEnabled: true });
    items = (await as(leader).put(url(`/events/${ev.id}/signup-items`)).send({ items: [{ label: 'Bread', needed: 2 }] })).body.signups;
  });

  test('setting the list with no items turns sign-ups off', async () => {
    const res = await as(leader).put(url(`/events/${ev.id}/signup-items`)).send({});
    expect(res.body.signups).toEqual([]);
    expect(db.prepare('SELECT signup_enabled FROM group_events WHERE id = ?').get(ev.id).signup_enabled).toBe(0);
    expect(lastLog()).toBe('Set the what to bring list for "Fellowship meal" (0 item(s))');
  });

  test('a leader cannot sign up somebody who is not on the roll; a member cannot sign up anybody', async () => {
    const stranger = addPerson('Stranger');
    expect((await as(leader).post(url(`/events/${ev.id}/signups`)).send({ itemId: items[0].id, directoryId: stranger })).body.error).toBe('They are not in this group');
    const res = await as(member).post(url(`/events/${ev.id}/signups`)).send({ itemId: items[0].id, directoryId: leaderPerson });
    expect(res.status).toBe(403);
  });

  test('signing up for something not on the list is a 400', async () => {
    expect((await as(member).post(url(`/events/${ev.id}/signups`)).send({ itemId: 99999 })).status).toBe(400);
  });

  test('a leader signing somebody up is named in the leaders\' bell by that person', async () => {
    // Made by the manager, so the leader (who is told) is not the one acting.
    await as(manager).post(url(`/events/${ev.id}/signups`)).send({ itemId: items[0].id, directoryId: memberPerson });
    expect(bell(leader.id, 'group-event-signup')[0].title).toBe('Jo Member is bringing Bread');
  });

  test('dropping a sign-up that is already gone is a 403', async () => {
    const res = await as(member).delete(url(`/events/${ev.id}/signups/99999`));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('That sign-up is already gone');
  });

  test('dropping your own, saved with no name, names you from your account', async () => {
    const claim = (await as(member).post(url(`/events/${ev.id}/signups`)).send({ itemId: items[0].id })).body.signups[0].claims[0];
    db.prepare("UPDATE group_event_signups SET user_name = '' WHERE id = ?").run(claim.id);
    db.prepare('DELETE FROM notifications').run();
    await as(member).delete(url(`/events/${ev.id}/signups/${claim.id}`));
    expect(bell(leader.id, 'group-event-signup')[0].title).toBe('Jo Member is no longer bringing Bread');
  });

  test('a leader dropping somebody else\'s tells them, with the date; on a meeting with no date, without', async () => {
    let claim = (await as(member).post(url(`/events/${ev.id}/signups`)).send({ itemId: items[0].id })).body.signups[0].claims[0];
    await as(leader).delete(url(`/events/${ev.id}/signups/${claim.id}`));
    expect(notices.churchGroups.mock.calls[0][1].lines[0]).toBe('Lee Leader has taken you off bringing Bread to "Fellowship meal" on 2026-10-11.');

    const undated = await meeting({ date: '' });
    const its = (await as(leader).put(url(`/events/${undated.id}/signup-items`)).send({ items: [{ label: 'Cups' }] })).body.signups;
    claim = (await as(member).post(url(`/events/${undated.id}/signups`)).send({ itemId: its[0].id })).body.signups[0].claims[0];
    await as(leader).delete(url(`/events/${undated.id}/signups/${claim.id}`));
    expect(notices.churchGroups.mock.calls[1][1].lines[0]).toBe('Lee Leader has taken you off bringing Cups to "Fellowship meal".');
  });

  test('after the meeting, dropping a sign-up tells nobody', async () => {
    const claim = (await as(member).post(url(`/events/${ev.id}/signups`)).send({ itemId: items[0].id })).body.signups[0].claims[0];
    keeping.churchToday.mockReturnValue('2026-12-01');
    db.prepare('DELETE FROM notifications').run();
    await as(leader).delete(url(`/events/${ev.id}/signups/${claim.id}`));
    expect(notices.churchGroups).not.toHaveBeenCalled();
    expect(bell(leader.id, 'group-event-signup')).toEqual([]);
  });
});
