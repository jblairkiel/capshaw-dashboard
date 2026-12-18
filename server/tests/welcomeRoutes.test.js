// The waiting-for-approval page: who the admins are, and who you signed in as.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db = require('../db');
const router = require('../routes/welcome');

function buildApp(user) {
  const app = express();
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/welcome', router);
  return app;
}

const addPerson = (name, cell) => db.prepare('INSERT INTO directory (name, cell) VALUES (?, ?)').run(name, cell).lastInsertRowid;
function addUser(name, role, { email = `${String(name).toLowerCase()}@example.com`, directoryId = null } = {}) {
  return db.prepare('INSERT INTO users (provider, provider_id, email, name, role, directory_id) VALUES (?,?,?,?,?,?)')
    .run('google', `${name}-${role}-${Math.random()}`, email, name, role, directoryId).lastInsertRowid;
}

beforeEach(() => {
  for (const t of ['user_areas', 'users', 'directory']) db.prepare(`DELETE FROM ${t}`).run();
});

describe('GET /api/welcome/contacts', () => {
  test('nobody signed in is turned away', async () => {
    const res = await request(buildApp(undefined)).get('/api/welcome/contacts');
    expect(res.status).toBe(401);
  });

  test('a pending account with no email gets a null email and approved false', async () => {
    const res = await request(buildApp({ name: 'Newcomer', email: '', provider: 'facebook', role: 'pending' }))
      .get('/api/welcome/contacts');
    expect(res.status).toBe(200);
    expect(res.body.approved).toBe(false);
    expect(res.body.you).toEqual({ name: 'Newcomer', email: null, provider: 'facebook' });
  });

  test('lists named admins only, by name, with a trimmed cell or null', async () => {
    addUser('zed', 'admin', { directoryId: addPerson('Zed', '  256-555-0101 ') });
    addUser('Amy', 'admin', { directoryId: addPerson('Amy', '   ') });
    addUser('bob', 'admin');                 // no directory entry at all
    addUser('   ', 'admin');                  // blank name: left out
    addUser('Member', 'approved');            // not an admin
    const res = await request(buildApp({ name: 'Me', email: 'me@example.com', provider: 'google', role: 'approved' }))
      .get('/api/welcome/contacts');
    expect(res.body.approved).toBe(true);
    expect(res.body.admins).toEqual([
      { name: 'Amy', cell: null },
      { name: 'bob', cell: null },
      { name: 'zed', cell: '256-555-0101' },
    ]);
  });
});
