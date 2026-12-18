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

const row = id => db.prepare('SELECT * FROM directory WHERE id=?').get(id);

let DAD, MEMBER;

beforeEach(() => {
  db.prepare('DELETE FROM users').run();
  db.prepare('DELETE FROM directory').run();
  DAD    = addPerson({ name: 'Ray Harris', address: '12 Oak St', zip: '35749' });
  MEMBER = { id: 1, role: 'approved', directory_id: DAD.id };
});

describe('PATCH /api/profile/person/:id — validation', () => {
  const patch = body => request(buildApp(MEMBER)).patch(`/api/profile/person/${DAD.id}`).send(body);

  test('refuses an empty or blank name and leaves the record alone', async () => {
    for (const name of ['', '   ']) {
      const res = await patch({ name });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Name cannot be empty');
    }
    expect(row(DAD.id).name).toBe('Ray Harris');
  });

  test('refuses a gender outside the fixed list, naming the allowed values', async () => {
    const res = await patch({ gender: 'other' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Gender must be one of: male, female');
    expect(row(DAD.id).gender ?? '').toBe('');
  });

  test('stores gender lowercased and trimmed, and an empty gender clears it', async () => {
    let res = await patch({ gender: '  MALE ' });
    expect(res.status).toBe(200);
    expect(row(DAD.id).gender).toBe('male');
    expect(JSON.parse(row(DAD.id).edited_fields)).toContain('gender');

    res = await patch({ gender: '' });
    expect(res.status).toBe(200);
    expect(row(DAD.id).gender).toBe('');
  });

  test('an edited_fields value that is JSON but not a list is replaced, not merged', async () => {
    db.prepare("UPDATE directory SET edited_fields='{\"cell\":true}' WHERE id=?").run(DAD.id);
    const res = await patch({ cell: '555-0100' });
    expect(res.status).toBe(200);
    expect(JSON.parse(row(DAD.id).edited_fields)).toEqual(['cell']);
  });

  test('an edited_fields value that is not JSON at all is treated as empty', async () => {
    db.prepare("UPDATE directory SET edited_fields='not json' WHERE id=?").run(DAD.id);
    const res = await patch({ city: 'Harvest' });
    expect(res.status).toBe(200);
    expect(JSON.parse(row(DAD.id).edited_fields)).toEqual(['city']);
  });
});

describe('photos — bad requests', () => {
  test('an unknown ?kind is a 400 and never looks anything up by name', async () => {
    for (const kind of ['bogus', 'constructor', '__proto__']) {
      const res = await request(buildApp(MEMBER)).get(`/api/profile/person/${DAD.id}/photo?kind=${kind}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('kind must be own or family');
    }
  });

  test('a file over 5 MB is a 400 with a plain message, and nothing is saved', async () => {
    const big = Buffer.alloc(5 * 1024 * 1024 + 1, 0);
    big.write('\x89PNG\r\n\x1a\n', 0, 'binary');
    const res = await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/photo`)
      .attach('photo', big, { filename: 'big.png', contentType: 'image/png' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, error: 'That photo is larger than 5 MB' });
    expect(row(DAD.id).own_photo ?? '').toBe('');
  });

  test('any other upload error (a file under the wrong field) is a 400 too', async () => {
    const res = await request(buildApp(MEMBER))
      .put(`/api/profile/person/${DAD.id}/family-photo`)
      .attach('picture', Buffer.from('\x89PNG\r\n\x1a\n', 'binary'), { filename: 'x.png', contentType: 'image/png' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, error: 'That photo could not be uploaded' });
    expect(row(DAD.id).photo ?? '').toBe('');
  });
});
