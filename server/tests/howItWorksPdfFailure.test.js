// GET /api/how-it-works/pdf when the PDF cannot be drawn: the member is told
// to try again rather than handed a broken download, and the cause is kept in
// the server log. The PDF is asked for with only the sections that member may
// read.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());
jest.mock('../lib/howItWorksPdf', () => ({ renderHowItWorks: jest.fn() }));

const request = require('supertest');
const express = require('express');
const docs = require('../lib/howItWorks');
const { renderHowItWorks } = require('../lib/howItWorksPdf');
const router = require('../routes/howItWorks');

const ADMIN  = { id: 1, role: 'admin' };
const MEMBER = { id: 2, role: 'approved', areas: [] };

function app(user) {
  const a = express();
  a.use((req, _res, next) => { req.user = user; next(); });
  a.use('/api/how-it-works', router);
  return a;
}

afterEach(() => jest.restoreAllMocks());

test('a PDF that fails to build is a 500 asking to try again, with the cause logged', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  renderHowItWorks.mockRejectedValueOnce(new Error('font missing'));
  const res = await request(app(MEMBER)).get('/api/how-it-works/pdf');
  expect(res.status).toBe(500);
  expect(res.headers['content-type']).toMatch(/json/);
  expect(res.headers['content-disposition']).toBeUndefined();
  expect(res.body).toEqual({ success: false, error: 'The PDF could not be built. Please try again.' });
  expect(log).toHaveBeenCalledWith('[how-it-works] could not build the PDF:', 'font missing');
});

test('the PDF is built from the sections that reader may see, and says whether they are an admin', async () => {
  renderHowItWorks.mockResolvedValue(Buffer.from('%PDF-1.3 fake'));
  await request(app(MEMBER)).get('/api/how-it-works/pdf').expect(200);
  expect(renderHowItWorks).toHaveBeenLastCalledWith({ sections: docs.sectionsFor(MEMBER), admin: false });
  await request(app(ADMIN)).get('/api/how-it-works/pdf').expect(200);
  expect(renderHowItWorks).toHaveBeenLastCalledWith({ sections: docs.sectionsFor(ADMIN), admin: true });
});
