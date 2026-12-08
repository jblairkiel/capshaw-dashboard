// ─── /api/work — Work & School ───────────────────────────────────────────────
//
// The picker suggestions, the directory card lines and the Find by work lookup,
// for any approved member; and the directory keeper's tools: typed titles,
// local terms and the members-by-field download. Saving one person's details
// is on the profile API (PUT /api/profile/person/:id/work), beside their other
// details.
// See lib/personWork.js and lib/workReference.js.

const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { requireApproved, requireArea, holdsArea } = require('../middleware/auth');
const actionLog = require('../lib/actionLog');
const ref  = require('../lib/workReference');
const work = require('../lib/personWork');
const { writeWorkbook } = require('../lib/xlsxWriter');

const viewerOf = req => ({ directory_id: req.user.directory_id, keeper: holdsArea(req.user, 'directory') });
const str = v => (typeof v === 'string' ? v : '');

const findOptions = req => ({
  code:     str(req.query.code),
  q:        str(req.query.q).slice(0, 80),
  field:    str(req.query.field),
  students: str(req.query.students),
  status:   str(req.query.status),
  includeRetired: req.query.retired !== '0',
});

// GET /api/work/titles?q=nurse&kind=occupation|major
router.get('/titles', requireApproved, (req, res) => {
  const kind = req.query.kind === 'major' ? 'major' : 'occupation';
  const q = str(req.query.q).slice(0, 80);
  res.json({ success: true, results: ref.search(db, q, { kind, limit: 8 }) });
});

// GET /api/work/directory — a card line for everyone who filled something in.
router.get('/directory', requireApproved, (req, res) => {
  res.json({ success: true, ...work.directoryLines(viewerOf(req)) });
});

// GET /api/work/fields — the browse list with counts.
router.get('/fields', requireApproved, (req, res) => {
  const { filled, total } = work.directoryLines(viewerOf(req));
  res.json({ success: true, ...work.fieldCounts(), filled, total, sources: ref.sources(db) });
});

// GET /api/work/find?code=29-1141.00 | q=nurse | field=29 | students=k12|all
//   &status=working|retired|home|student &retired=0
router.get('/find', requireApproved, (req, res) => {
  const result = work.find(viewerOf(req), findOptions(req));
  if (result.error) return res.status(400).json({ success: false, error: result.error });
  res.json({ success: true, ...result });
});

// ─── Keeper tools ─────────────────────────────────────────────────────────────

const keeper = requireArea('directory');

// A file name a download can carry: letters, digits and a few marks.
const fileSafe = s => String(s).replace(/[^A-Za-z0-9 &().,'-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

// GET /api/work/export — the members by field as an Excel workbook, with the
// same choices as /find. Nothing picked: everybody, by field, and the students.
// For whoever looks after the directory, as it puts everybody's phone, email
// and address in one file.
router.get('/export', keeper, async (req, res) => {
  const result = work.exportSheets(viewerOf(req), findOptions(req));
  if (result.error) return res.status(400).json({ success: false, error: result.error });
  try {
    const buffer = await writeWorkbook({ sheets: result.sheets });
    const date = new Date().toISOString().slice(0, 10);
    const name = `Capshaw ${fileSafe(result.title) || 'members'} ${date}.xlsx`;
    actionLog.record(req.user, {
      area: 'directory', action: 'other', entity: 'member list',
      summary: `Downloaded ${result.title} (${result.count} ${result.count === 1 ? 'person' : 'people'})`,
    });
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    });
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ success: false, error: `Could not make the file: ${err.message}` });
  }
});

router.get('/typed', keeper, (req, res) => {
  res.json({ success: true, typed: work.typedTitles(), terms: work.terms() });
});

router.post('/typed/match', keeper, (req, res) => {
  const result = work.matchTyped(str(req.body?.title), str(req.body?.code), req.user.id);
  if (result.error) return res.status(400).json({ success: false, error: result.error });
  actionLog.record(req.user, {
    area: 'directory', action: 'update', entity: 'work title',
    summary: `Matched the typed title "${str(req.body.title).trim()}" to ${result.occupation} (${result.changed} ${result.changed === 1 ? 'person' : 'people'})`,
  });
  res.json({ success: true, ...result, typed: work.typedTitles(), terms: work.terms() });
});

router.post('/terms', keeper, (req, res) => {
  const result = work.addTerm(str(req.body?.term), str(req.body?.code), req.user.id);
  if (result.error) return res.status(400).json({ success: false, error: result.error });
  actionLog.record(req.user, {
    area: 'directory', action: 'create', entity: 'work title',
    summary: `Added "${result.term}" to the job titles people can pick`,
  });
  res.json({ success: true, terms: work.terms() });
});

router.delete('/terms/:id', keeper, (req, res) => {
  if (!work.removeTerm(Number(req.params.id))) {
    return res.status(404).json({ success: false, error: 'That term is not on the list' });
  }
  actionLog.record(req.user, {
    area: 'directory', action: 'delete', entity: 'work title',
    summary: 'Removed a local job title',
  });
  res.json({ success: true, terms: work.terms() });
});

module.exports = router;
