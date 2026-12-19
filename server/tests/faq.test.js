// The FAQ's tab: that the questions for admins only ever reach an admin, that
// they come in topic order, and that every question is written the way the
// page draws it (a known topic, a unique id, a question, plain blocks).
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const faq = require('../lib/faq');
const router = require('../routes/howItWorks');

const ADMIN  = { id: 1, role: 'admin' };
const MEMBER = { id: 2, role: 'approved', areas: [] };
const KEEPER = { id: 3, role: 'approved', areas: ['directory'] };

function app(user) {
  const a = express();
  a.use((req, _res, next) => { req.user = user; next(); });
  a.use('/api/how-it-works', router);
  return a;
}

describe('who reads what', () => {
  test('a member gets the questions for everyone, and none for admins', async () => {
    const res = await request(app(MEMBER)).get('/api/how-it-works/faq');
    expect(res.status).toBe(200);
    expect(res.body.admin).toBe(false);
    expect(res.body.faqs.length).toBeGreaterThan(20);
    expect(res.body.faqs.every(f => f.audience === 'everyone')).toBe(true);
    expect(res.body.topics.map(t => t.id)).not.toContain('admins');
    expect(JSON.stringify(res.body)).not.toContain('View as');
  });

  test('holding an area does not make anybody an admin here', async () => {
    const res = await request(app(KEEPER)).get('/api/how-it-works/faq');
    expect(res.body.admin).toBe(false);
    expect(res.body.faqs.some(f => f.audience === 'admins')).toBe(false);
  });

  test('an admin gets everything, the admin questions last', async () => {
    const res = await request(app(ADMIN)).get('/api/how-it-works/faq');
    expect(res.body.admin).toBe(true);
    expect(res.body.faqs).toHaveLength(faq.FAQS.length);
    expect(res.body.topics.at(-1)).toEqual({ id: 'admins', label: 'For admins' });
    expect(res.body.faqs.at(-1).audience).toBe('admins');
  });

  test('the questions come in the order of their topics', async () => {
    const res = await request(app(ADMIN)).get('/api/how-it-works/faq');
    const order = res.body.faqs.map(f => res.body.topics.findIndex(t => t.id === f.topic));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // Signing in comes first: it is what a new member needs before anything.
    expect(res.body.faqs[0].topic).toBe('account');
  });
});

describe('every question is written the way the page draws it', () => {
  const topics = new Set(faq.TOPICS.map(t => t.id));
  const PLAIN = ['p', 'list', 'steps', 'note'];

  test('ids are unique', () => {
    const ids = faq.FAQS.map(f => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test.each(faq.FAQS.map(f => [f.id, f]))('%s', (_id, f) => {
    expect(topics.has(f.topic)).toBe(true);
    expect(['everyone', 'admins']).toContain(f.audience);
    expect(f.q.trim().endsWith('?')).toBe(true);
    expect(f.blocks.length).toBeGreaterThan(0);
    for (const block of f.blocks) {
      const keys = Object.keys(block);
      expect(keys).toHaveLength(1);
      expect(PLAIN).toContain(keys[0]);
    }
  });

  test('the admin topic holds only questions for admins, and only it does', () => {
    for (const f of faq.FAQS) expect(f.topic === 'admins').toBe(f.audience === 'admins');
  });

  test('every topic has a question', () => {
    for (const t of faq.TOPICS) expect(faq.FAQS.some(f => f.topic === t.id)).toBe(true);
  });
});
