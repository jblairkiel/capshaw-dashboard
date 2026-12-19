// ─── /api/household-address — Move household ─────────────────────────────────
//
//   GET  /lookup?q=                 suggested addresses for what has been typed
//   GET  /lookup/place/:placeId     the full address of a picked suggestion
//   GET  /:personId                 the household, its address, and how that
//                                   address was set
//   POST /:personId/move            { address, city, state, zip, placeId?,
//                                     memberIds?, confirmJoin? }
//
// Moving is for a parent in the household, the same people who may change the
// family photo (lib/householdRights.js), and for whoever looks after the
// directory, for anybody. The lookup is for any approved member, since it
// only answers with what Google would show them on a map.
//
// See lib/householdMove.js and lib/addressLookup.js.
const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { requireApproved, holdsArea } = require('../middleware/auth');
const { numericParams } = require('../middleware/numericParams');
const { rateLimit } = require('../middleware/rateLimit');
const actionLog = require('../lib/actionLog');
const addressLookup = require('../lib/addressLookup');
const householdMove = require('../lib/householdMove');
const householdRights = require('../lib/householdRights');

const getPerson = id => db.prepare('SELECT * FROM directory WHERE id = ?').get(id);

// A suggestion is asked for as somebody types (the page waits for a pause),
// so this is generous for a person and a cap on anything running away.
const limitLookup = rateLimit({ max: 300, message: 'Too many address lookups just now. Please wait a few minutes and try again.' });

// Moving belongs to the whole household, like the family photo: a parent at
// the address, or the church office for anybody (lib/householdRights.js).
const canMove = (user, person) => householdRights.canEditHousehold(user, person);

function movablePerson(req, res) {
  const person = getPerson(req.params.personId);
  if (!person) { res.status(404).json({ success: false, error: 'Person not found' }); return null; }
  if (!canMove(req.user, person)) {
    res.status(403).json({ success: false, error: 'Only a parent in the household can move it' });
    return null;
  }
  return person;
}

// ─── Lookup ───────────────────────────────────────────────────────────────────

router.get('/lookup', requireApproved, limitLookup, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const result = await addressLookup.suggest(q);
  res.json({ success: true, ...result });
});

router.get('/lookup/place/:placeId', requireApproved, limitLookup, async (req, res) => {
  const result = await addressLookup.place(req.params.placeId);
  if (result.status === 'ok') return res.json({ success: true, place: result.place });
  if (result.status === 'not-found') return res.status(404).json({ success: false, error: 'That address could not be found. Type it in by hand instead.' });
  res.status(502).json({ success: false, error: 'The address lookup is not answering just now. Type the address in by hand instead.' });
});

// ─── The household ────────────────────────────────────────────────────────────

router.get('/:personId', requireApproved, numericParams('personId'), (req, res) => {
  const person = movablePerson(req, res);
  if (!person) return;
  res.json({ success: true, ...householdMove.summary(person), lookup: addressLookup.config().configured });
});

router.post('/:personId/move', requireApproved, numericParams('personId'), async (req, res) => {
  const person = movablePerson(req, res);
  if (!person) return;

  const result = await householdMove.move({ actor: req.user, person, body: req.body || {} });
  if (result.status === 'invalid') return res.status(400).json({ success: false, error: result.error });
  if (result.status === 'joins') {
    return res.status(409).json({
      success: false,
      code: 'joins_household',
      names: result.names,
      error: `${result.names.join(', ')} already ${result.names.length === 1 ? 'lives' : 'live'} at that address. Moving there makes you one household.`,
    });
  }

  const { fields, moved, before, source, joined } = result;
  const where = [fields.address, fields.city, [fields.state, fields.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  actionLog.record(req.user, {
    area:     holdsArea(req.user, 'directory') ? 'directory' : 'my-household',
    action:   'update',
    entity:   'household address',
    entityId: person.id,
    summary:  `Moved ${moved.map(p => p.name).join(', ')} to ${where}`
      + (source === 'manual' ? ' (typed in by hand)' : ' (confirmed by address lookup)'),
    details:  {
      household: moved.map(p => p.id),
      from: Object.fromEntries(householdMove.ADDRESS_FIELDS.map(k => [k, before[0][k] || ''])),
      to: fields,
      source,
      joined,
    },
  });
  res.json({ success: true, source, moved: moved.map(p => p.id), joined, household: result.household });
});

module.exports = router;
