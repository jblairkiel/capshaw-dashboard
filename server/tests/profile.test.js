jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request       = require('supertest');
const express       = require('express');
const db            = require('../db');
const profileRouter = require('../routes/profile');

function buildApp(user = null) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/profile', profileRouter);
  return app;
}

function addPerson(fields) {
  const cols = Object.keys(fields);
  const { lastInsertRowid: id } = db.prepare(
    `INSERT INTO directory (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
  ).run(...cols.map(c => fields[c]));
  return db.prepare('SELECT * FROM directory WHERE id=?').get(id);
}

// The Harris household (two people at one address), plus an unrelated person.
let DAD, MUM, KID, STRANGER;
let MEMBER, ADMIN, PENDING, UNLINKED;

beforeEach(() => {
  db.prepare('DELETE FROM worship_preferences').run();
  db.prepare('DELETE FROM worship_profile').run();
  db.prepare('DELETE FROM users').run();
  db.prepare('DELETE FROM directory').run();

  DAD      = addPerson({ name: 'Ray Harris',  address: '12 Oak St', zip: '35749', email: 'ray@example.com' });
  MUM      = addPerson({ name: 'Jo Harris',   address: '12 Oak St', zip: '35749', email: 'jo@example.com' });
  KID      = addPerson({ name: 'Sam Harris',  address: '12 Oak St', zip: '35749' });
  STRANGER = addPerson({ name: 'Pat Nolan',   address: '99 Elm St', zip: '35749' });

  MEMBER   = { id: 1, role: 'approved', directory_id: DAD.id };
  ADMIN    = { id: 2, role: 'admin',    directory_id: null };
  PENDING  = { id: 3, role: 'pending',  directory_id: MUM.id };
  UNLINKED = { id: 4, role: 'approved', directory_id: null };
});

// ─── GET /me ──────────────────────────────────────────────────────────────────

describe('GET /api/profile/me', () => {
  test('401 with no session user', async () => {
    const res = await request(buildApp(null)).get('/api/profile/me');
    expect(res.status).toBe(401);
  });

  test('returns the linked person and their whole household', async () => {
    const res = await request(buildApp(MEMBER)).get('/api/profile/me');
    expect(res.status).toBe(200);
    expect(res.body.linked).toBe(true);
    expect(res.body.person.name).toBe('Ray Harris');
    expect(res.body.household.map(p => p.name).sort())
      .toEqual(['Jo Harris', 'Ray Harris', 'Sam Harris']);
    expect(res.body.household.map(p => p.name)).not.toContain('Pat Nolan');
  });

  test('reports an unlinked account rather than failing', async () => {
    const res = await request(buildApp(UNLINKED)).get('/api/profile/me');
    expect(res.status).toBe(200);
    expect(res.body.linked).toBe(false);
    expect(res.body.person).toBeNull();
    expect(res.body.household).toEqual([]);
  });

  test('offers the worship role vocabulary', async () => {
    const res = await request(buildApp(MEMBER)).get('/api/profile/me');
    expect(res.body.roles).toContain('Song Leader');
    expect(res.body.levels).toEqual(['preferred', 'willing', 'unavailable']);
  });
});

// ─── PATCH /person/:id — contact details ──────────────────────────────────────

describe('PATCH /api/profile/person/:id', () => {
  test('a member may edit their own entry', async () => {
    const res = await request(buildApp(MEMBER))
      .patch(`/api/profile/person/${DAD.id}`)
      .send({ cell: '(256) 555-0142' });
    expect(res.status).toBe(200);
    expect(res.body.person.cell).toBe('(256) 555-0142');
  });

  test('a member may edit someone else in their household', async () => {
    const res = await request(buildApp(MEMBER))
      .patch(`/api/profile/person/${KID.id}`)
      .send({ phone: '(256) 555-0199' });
    expect(res.status).toBe(200);
    expect(res.body.person.phone).toBe('(256) 555-0199');
  });

  test('403 when reaching into another household', async () => {
    const res = await request(buildApp(MEMBER))
      .patch(`/api/profile/person/${STRANGER.id}`)
      .send({ phone: '(256) 555-0000' });
    expect(res.status).toBe(403);
    expect(db.prepare('SELECT phone FROM directory WHERE id=?').get(STRANGER.id).phone).toBe('');
  });

  test('403 for an account not linked to anyone', async () => {
    const res = await request(buildApp(UNLINKED))
      .patch(`/api/profile/person/${DAD.id}`)
      .send({ phone: '(256) 555-0000' });
    expect(res.status).toBe(403);
  });

  test('403 for a pending user, even on their own entry', async () => {
    const res = await request(buildApp(PENDING))
      .patch(`/api/profile/person/${MUM.id}`)
      .send({ phone: '(256) 555-0000' });
    expect(res.status).toBe(403);
  });

  test('an admin may edit anybody', async () => {
    const res = await request(buildApp(ADMIN))
      .patch(`/api/profile/person/${STRANGER.id}`)
      .send({ phone: '(256) 555-0123', notes: 'Prefers texts' });
    expect(res.status).toBe(200);
    expect(res.body.person.phone).toBe('(256) 555-0123');
    expect(res.body.person.notes).toBe('Prefers texts');
  });

  test('records which fields were hand-edited so a re-scrape leaves them alone', async () => {
    await request(buildApp(MEMBER)).patch(`/api/profile/person/${DAD.id}`).send({ cell: '(256) 555-0142' });
    await request(buildApp(MEMBER)).patch(`/api/profile/person/${DAD.id}`).send({ notes: 'Deacon' });
    const row = db.prepare('SELECT edited_fields FROM directory WHERE id=?').get(DAD.id);
    expect(JSON.parse(row.edited_fields).sort()).toEqual(['cell', 'notes']);
  });

  test('400 with no editable fields, and ignores unknown ones', async () => {
    const res = await request(buildApp(MEMBER))
      .patch(`/api/profile/person/${DAD.id}`)
      .send({ id: 999, edited_fields: '["everything"]' });
    expect(res.status).toBe(400);
    expect(db.prepare('SELECT id FROM directory WHERE id=?').get(DAD.id)).toBeTruthy();
  });

  test('400 when blanking the name', async () => {
    const res = await request(buildApp(MEMBER))
      .patch(`/api/profile/person/${DAD.id}`)
      .send({ name: '   ' });
    expect(res.status).toBe(400);
    expect(db.prepare('SELECT name FROM directory WHERE id=?').get(DAD.id).name).toBe('Ray Harris');
  });

  test('a member cannot remove a home address, but can correct it', async () => {
    for (const body of [{ address: '' }, { address: '   ' }, { zip: '' }, { city: '' }]) {
      const res = await request(buildApp(MEMBER)).patch(`/api/profile/person/${DAD.id}`).send(body);
      // City is blank already, so clearing it again removes nothing.
      if (body.city !== undefined) { expect(res.status).toBe(200); continue; }
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('A home address cannot be removed. Change it here, or use Move household if you have moved.');
    }
    expect(db.prepare('SELECT address, zip FROM directory WHERE id=?').get(DAD.id)).toEqual({ address: '12 Oak St', zip: '35749' });

    const fixed = await request(buildApp(MEMBER)).patch(`/api/profile/person/${DAD.id}`).send({ address: '12 Oak Street' });
    expect(fixed.status).toBe(200);
    expect(fixed.body.person.address).toBe('12 Oak Street');
  });

  test('a member with no address on file may leave it blank', async () => {
    const loner = addPerson({ name: 'Chris Bell' });
    const res = await request(buildApp({ id: 9, role: 'approved', directory_id: loner.id }))
      .patch(`/api/profile/person/${loner.id}`).send({ address: '', cell: '(256) 555-0100' });
    expect(res.status).toBe(200);
  });

  test('the church office may still clear an address', async () => {
    const res = await request(buildApp(ADMIN)).patch(`/api/profile/person/${STRANGER.id}`).send({ address: '', zip: '' });
    expect(res.status).toBe(200);
    expect(db.prepare('SELECT address, zip FROM directory WHERE id=?').get(STRANGER.id)).toEqual({ address: '', zip: '' });
  });

  test('404 for an unknown person', async () => {
    const res = await request(buildApp(ADMIN)).patch('/api/profile/person/9999').send({ phone: '1' });
    expect(res.status).toBe(404);
  });

  test('someone with no address is a household of one', async () => {
    const loner  = addPerson({ name: 'Chris Bell' });
    const other  = addPerson({ name: 'Dana Reed' });
    const asLoner = { id: 9, role: 'approved', directory_id: loner.id };
    const res = await request(buildApp(asLoner))
      .patch(`/api/profile/person/${other.id}`)
      .send({ phone: '(256) 555-0000' });
    expect(res.status).toBe(403);
  });
});

// ─── PUT /person/:id/worship — role preferences ───────────────────────────────

describe('PUT /api/profile/person/:id/worship', () => {
  test('saves preferences and notes for yourself', async () => {
    const res = await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/worship`)
      .send({ preferences: { 'Song Leader': 'preferred', Usher: 'willing' }, notes: 'Away in July' });
    expect(res.status).toBe(200);
    expect(res.body.person.worship.preferences).toEqual({ 'Song Leader': 'preferred', Usher: 'willing' });
    expect(res.body.person.worship.notes).toBe('Away in July');
  });

  test('saves preferences for someone else in the household', async () => {
    const res = await request(buildApp(MEMBER))
      .put(`/api/profile/person/${KID.id}/worship`)
      .send({ preferences: { Visuals: 'willing' } });
    expect(res.status).toBe(200);
    expect(res.body.person.worship.preferences).toEqual({ Visuals: 'willing' });
  });

  test('403 for another household', async () => {
    const res = await request(buildApp(MEMBER))
      .put(`/api/profile/person/${STRANGER.id}/worship`)
      .send({ preferences: { Usher: 'willing' } });
    expect(res.status).toBe(403);
  });

  test('an admin may set anybody\'s preferences', async () => {
    const res = await request(buildApp(ADMIN))
      .put(`/api/profile/person/${STRANGER.id}/worship`)
      .send({ preferences: { 'Opening Prayer': 'preferred' } });
    expect(res.status).toBe(200);
    expect(res.body.person.worship.preferences).toEqual({ 'Opening Prayer': 'preferred' });
  });

  test('replaces the previous set rather than merging', async () => {
    await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/worship`)
      .send({ preferences: { 'Song Leader': 'preferred', Usher: 'willing' } });
    const res = await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/worship`)
      .send({ preferences: { Usher: 'unavailable' } });
    expect(res.body.person.worship.preferences).toEqual({ Usher: 'unavailable' });
  });

  test('a null level clears that role', async () => {
    await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/worship`)
      .send({ preferences: { Usher: 'willing' } });
    const res = await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/worship`)
      .send({ preferences: { Usher: null } });
    expect(res.body.person.worship.preferences).toEqual({});
  });

  test('400 for an unknown role, writing nothing', async () => {
    await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/worship`)
      .send({ preferences: { Usher: 'willing' } });
    const res = await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/worship`)
      .send({ preferences: { 'Chief Bottle Washer': 'preferred' } });
    expect(res.status).toBe(400);
    // The earlier preference must survive a rejected write.
    expect(db.prepare('SELECT level FROM worship_preferences WHERE directory_id=?').get(DAD.id).level).toBe('willing');
  });

  test('400 for an unknown level', async () => {
    const res = await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/worship`)
      .send({ preferences: { Usher: 'maybe' } });
    expect(res.status).toBe(400);
  });

  test('400 when preferences is missing or not an object', async () => {
    for (const body of [{}, { preferences: 'Usher' }, { preferences: ['Usher'] }]) {
      const res = await request(buildApp(MEMBER))
        .put(`/api/profile/person/${DAD.id}/worship`)
        .send(body);
      expect(res.status).toBe(400);
    }
  });

  test('leaves notes untouched when they are not supplied', async () => {
    await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/worship`)
      .send({ preferences: {}, notes: 'Away in July' });
    const res = await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/worship`)
      .send({ preferences: { Usher: 'willing' } });
    expect(res.body.person.worship.notes).toBe('Away in July');
  });
});

// ─── GET /person/:id ──────────────────────────────────────────────────────────

describe('GET /api/profile/person/:id', () => {
  test('a member may read their own household', async () => {
    const res = await request(buildApp(MEMBER)).get(`/api/profile/person/${KID.id}`);
    expect(res.status).toBe(200);
    expect(res.body.person.name).toBe('Sam Harris');
  });

  test('403 for another household', async () => {
    const res = await request(buildApp(MEMBER)).get(`/api/profile/person/${STRANGER.id}`);
    expect(res.status).toBe(403);
  });
});

// ─── GET /person/:id/photo ────────────────────────────────────────────────────

describe('GET /api/profile/person/:id/photo', () => {
  test('404 when the person has no photo on file', async () => {
    const res = await request(buildApp(MEMBER)).get(`/api/profile/person/${DAD.id}/photo`);
    expect(res.status).toBe(404);
  });

  test('403 for someone in another household, even if they have a photo', async () => {
    db.prepare('UPDATE directory SET photo=? WHERE id=?').run('abc.jpg', STRANGER.id);
    const res = await request(buildApp(MEMBER)).get(`/api/profile/person/${STRANGER.id}/photo`);
    expect(res.status).toBe(403);
  });

  test('404 rather than a crash when the row names a file that is gone', async () => {
    db.prepare('UPDATE directory SET photo=? WHERE id=?').run('deadbeef.jpg', DAD.id);
    const res = await request(buildApp(MEMBER)).get(`/api/profile/person/${DAD.id}/photo`);
    expect(res.status).toBe(404);
  });

  test('404 for a stored filename that tries to escape the photo directory', async () => {
    db.prepare('UPDATE directory SET photo=? WHERE id=?').run('../../../etc/passwd', DAD.id);
    const res = await request(buildApp(MEMBER)).get(`/api/profile/person/${DAD.id}/photo`);
    expect(res.status).toBe(404);
  });

  test('404 for an unknown person', async () => {
    const res = await request(buildApp(ADMIN)).get('/api/profile/person/9999/photo');
    expect(res.status).toBe(404);
  });
});

// ─── Payload ──────────────────────────────────────────────────────────────────

describe('person payload', () => {
  test('reports whether a photo exists without leaking the filename', async () => {
    db.prepare('UPDATE directory SET photo=? WHERE id=?').run('abc.jpg', DAD.id);
    const res = await request(buildApp(MEMBER)).get('/api/profile/me');
    expect(res.body.person.has_photo).toBe(true);
    expect(res.body.person.photo).toBeUndefined();
  });

  test('has_photo is false when there is none', async () => {
    const res = await request(buildApp(MEMBER)).get('/api/profile/me');
    expect(res.body.person.has_photo).toBe(false);
  });
});

// ─── Family and individual photos ─────────────────────────────────────────────
// A person's own photo is theirs; the family photo belongs to everybody at the
// address. Anybody without their own photo is shown with the family's.

describe('photos: family and individual', () => {
  const fs   = require('fs');
  const path = require('path');
  const photoDir = process.env.CAPSHAW_PHOTO_DIR;

  // Two different 1x1 PNGs, so they hash to two different files.
  const PNG_A = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000155a2415a0000000049454e44ae426082', 'hex');
  const PNG_B = Buffer.concat([PNG_A, Buffer.from('extra')]);

  const KEEPER = { id: 5, role: 'approved', areas: ['directory'], directory_id: null };

  const row = id => db.prepare('SELECT * FROM directory WHERE id=?').get(id);
  const putOwn    = (user, id, buf = PNG_A) => request(buildApp(user)).put(`/api/profile/person/${id}/photo`).attach('photo', buf, { filename: 'me.png', contentType: 'image/png' });
  const putFamily = (user, id, buf = PNG_B) => request(buildApp(user)).put(`/api/profile/person/${id}/family-photo`).attach('photo', buf, { filename: 'us.png', contentType: 'image/png' });

  beforeEach(() => {
    fs.mkdirSync(photoDir, { recursive: true });
    for (const f of fs.readdirSync(photoDir)) fs.unlinkSync(path.join(photoDir, f));
  });

  test('a member can put up their own photo, and it is marked as edited', async () => {
    const res = await putOwn(MEMBER, DAD.id);
    expect(res.status).toBe(200);
    expect(res.body.person).toMatchObject({ has_photo: true, has_own_photo: true, has_family_photo: false });
    expect(row(DAD.id).own_photo).toMatch(/\.png$/);
    expect(JSON.parse(row(DAD.id).edited_fields)).toContain('own_photo');
    expect(res.body.person.own_photo).toBeUndefined();
  });

  test('a member can set photos for anybody in their household', async () => {
    expect((await putOwn(MEMBER, KID.id)).status).toBe(200);
    expect(row(KID.id).own_photo).not.toBe('');
  });

  test('a member cannot set photos for another household', async () => {
    expect((await putOwn(MEMBER, STRANGER.id)).status).toBe(403);
    expect((await putFamily(MEMBER, STRANGER.id)).status).toBe(403);
    expect((await request(buildApp(MEMBER)).delete(`/api/profile/person/${STRANGER.id}/photo`)).status).toBe(403);
    expect(row(STRANGER.id).own_photo).toBe('');
  });

  test('the directory keeper can set anybody\'s photos', async () => {
    expect((await putOwn(KEEPER, STRANGER.id)).status).toBe(200);
    expect((await putFamily(KEEPER, STRANGER.id)).status).toBe(200);
  });

  test('a pending account cannot upload', async () => {
    expect((await putOwn(PENDING, MUM.id)).status).toBe(403);
  });

  // The page shrinks photos to at most 2048 pixels on the longest side before
  // sending them; anything bigger that still arrives is turned away.
  const sized = (width, height) => {
    const b = Buffer.from(PNG_A);
    b.writeUInt32BE(width, 16);
    b.writeUInt32BE(height, 20);
    return b;
  };

  test('a photo up to 2048 pixels on its longest side is kept', async () => {
    expect((await putOwn(MEMBER, DAD.id, sized(2048, 1536))).status).toBe(200);
    expect((await putFamily(MEMBER, DAD.id, sized(1536, 2048))).status).toBe(200);
  });

  test('a bigger photo is turned away, own or family, and nothing changes', async () => {
    let res = await putOwn(MEMBER, DAD.id, sized(4032, 3024));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('That photo is 4032 × 3024 pixels. Choose a size of 2048 pixels or smaller and try again.');
    res = await putFamily(MEMBER, DAD.id, sized(2000, 2049));
    expect(res.status).toBe(400);
    expect(row(DAD.id).own_photo).toBe('');
    expect(row(DAD.id).photo).toBe('');
    expect(fs.readdirSync(photoDir)).toHaveLength(0);
  });

  test('a family photo goes to everybody at the address and nobody else', async () => {
    const res = await putFamily(MEMBER, KID.id);
    expect(res.status).toBe(200);
    const file = row(DAD.id).photo;
    expect(file).toMatch(/\.png$/);
    expect(row(MUM.id).photo).toBe(file);
    expect(row(KID.id).photo).toBe(file);
    expect(row(STRANGER.id).photo).toBe('');
    expect(res.body.household).toHaveLength(3);
    expect(res.body.household.every(p => p.has_family_photo)).toBe(true);
    for (const id of [DAD.id, MUM.id, KID.id]) expect(JSON.parse(row(id).edited_fields)).toContain('photo');
  });

  test('without an own photo the family photo is the face; with one, the own photo is', async () => {
    await putFamily(MEMBER, DAD.id);
    const family = fs.readFileSync(path.join(photoDir, row(DAD.id).photo));
    let res = await request(buildApp(MEMBER)).get(`/api/profile/person/${MUM.id}/photo`);
    expect(res.status).toBe(200);
    expect(Buffer.compare(res.body, family)).toBe(0);

    await putOwn(MEMBER, MUM.id, PNG_A);
    res = await request(buildApp(MEMBER)).get(`/api/profile/person/${MUM.id}/photo`);
    expect(Buffer.compare(res.body, PNG_A)).toBe(0);

    // Either can still be asked for by kind.
    res = await request(buildApp(MEMBER)).get(`/api/profile/person/${MUM.id}/photo?kind=family`);
    expect(Buffer.compare(res.body, family)).toBe(0);
    for (const kind of ['nonsense', 'constructor', '__proto__', 'toString']) {
      res = await request(buildApp(MEMBER)).get(`/api/profile/person/${MUM.id}/photo?kind=${kind}`);
      expect(res.status).toBe(400);
    }
    res = await request(buildApp(MEMBER)).get(`/api/profile/person/${MUM.id}/photo?kind=own&kind=family`);
    expect(res.status).toBe(200);
  });

  test('taking down an own photo falls back to the family photo', async () => {
    await putFamily(MEMBER, DAD.id);
    await putOwn(MEMBER, DAD.id);
    const res = await request(buildApp(MEMBER)).delete(`/api/profile/person/${DAD.id}/photo`);
    expect(res.status).toBe(200);
    expect(res.body.person).toMatchObject({ has_photo: true, has_own_photo: false, has_family_photo: true });
  });

  test('taking down the family photo clears it for the household', async () => {
    await putFamily(MEMBER, DAD.id);
    const res = await request(buildApp(MEMBER)).delete(`/api/profile/person/${MUM.id}/family-photo`);
    expect(res.status).toBe(200);
    expect([DAD, MUM, KID].map(p => row(p.id).photo)).toEqual(['', '', '']);
  });

  test('refuses a file that is not an image, and a missing file', async () => {
    let res = await request(buildApp(MEMBER)).put(`/api/profile/person/${DAD.id}/photo`)
      .attach('photo', Buffer.from('not a picture at all'), { filename: 'x.png', contentType: 'image/png' });
    expect(res.status).toBe(400);
    res = await request(buildApp(MEMBER)).put(`/api/profile/person/${DAD.id}/photo`)
      .attach('photo', Buffer.from('hello'), { filename: 'x.txt', contentType: 'text/plain' });
    expect(res.status).toBe(400);
    expect(row(DAD.id).own_photo).toBe('');
  });

  test('a scraped family photo already on file keeps working with no own photo', async () => {
    db.prepare('UPDATE directory SET photo=? WHERE id=?').run('abc.jpg', DAD.id);
    const res = await request(buildApp(MEMBER)).get('/api/profile/me');
    expect(res.body.person).toMatchObject({ has_photo: true, has_family_photo: true, has_own_photo: false });
  });
});
