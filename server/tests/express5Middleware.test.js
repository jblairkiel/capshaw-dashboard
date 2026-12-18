// The two small pieces that keep Express 4 behaviour on Express 5: digit-only
// route parameters, and an empty object for a request that has no body.
const express = require('express');
const request = require('supertest');
const { numericParams } = require('../middleware/numericParams');
const { emptyBody } = require('../middleware/emptyBody');

describe('numericParams', () => {
  const app = express();
  app.get('/lists/:id', numericParams('id'), (req, res) => res.json({ route: 'one', id: req.params.id }));
  app.get('/lists/:id', (req, res) => res.json({ route: 'other', id: req.params.id }));
  app.get('/pair/:a/:b', numericParams('a', 'b'), (req, res) => res.json({ route: 'pair' }));

  test('a numeric id reaches the route', async () => {
    const res = await request(app).get('/lists/42');
    expect(res.body).toEqual({ route: 'one', id: '42' });
  });

  test('anything else skips to the next route, as the old pattern did', async () => {
    const res = await request(app).get('/lists/calendar');
    expect(res.body).toEqual({ route: 'other', id: 'calendar' });
  });

  test('every named parameter has to be digits', async () => {
    expect((await request(app).get('/pair/1/2')).body).toEqual({ route: 'pair' });
    expect((await request(app).get('/pair/1/x')).status).toBe(404);
  });

  test('a name the route does not have counts as not digits', () => {
    const next = jest.fn();
    numericParams('missing')({ params: {} }, {}, next);
    expect(next).toHaveBeenCalledWith('route');
  });
});

describe('emptyBody', () => {
  const app = express();
  app.use(express.json());
  app.use(emptyBody);
  app.post('/echo', (req, res) => res.json({ body: req.body }));

  test('a POST with no body gets an empty object', async () => {
    const res = await request(app).post('/echo');
    expect(res.body).toEqual({ body: {} });
  });

  test('a JSON body is left as parsed', async () => {
    const res = await request(app).post('/echo').send({ name: 'Blair' });
    expect(res.body).toEqual({ body: { name: 'Blair' } });
  });
});
