// ─── /api/directory-grid ─────────────────────────────────────────────────────
// Member Directory → Data validation: the grid and its reports
// (lib/directoryGrid.js), and the profile update email (mail/directoryUpdate.js).
// Everything here is for whoever looks after the directory, and admins: it
// puts everybody's details, birth years included, in one place.

const express = require('express');
const router  = express.Router();
const { requireArea } = require('../middleware/auth');
const actionLog = require('../lib/actionLog');
const grid = require('../lib/directoryGrid');
const xlsx = require('../lib/xlsxWriter');
const updateMail = require('../mail/directoryUpdate');

router.use(requireArea('directory'));

// GET /api/directory-grid — the columns, the reports with their counts, every
// person as a row, and the most recent saves (for Undo).
router.get('/', (req, res) => {
  res.json({ success: true, ...grid.grid(), saves: grid.recentSaves(), lastUpdateEmail: updateMail.lastSend() });
});

// POST /api/directory-grid/changes { changes: [{ id, field, from, to }] }
// 400 with errors when a value cannot be saved (and then nothing is saved);
// otherwise the people it touched, and any cell somebody else had changed.
router.post('/changes', (req, res) => {
  const result = grid.saveChanges(req.body?.changes, req.user);
  if (result.errors.length) {
    return res.status(400).json({ success: false, error: result.errors[0].error, errors: result.errors, conflicts: result.conflicts });
  }
  res.json({ success: true, ...result, saves: grid.recentSaves() });
});

// POST /api/directory-grid/saves/:id/undo — put back what one save changed.
router.post('/saves/:id/undo', (req, res) => {
  const result = grid.undoSave(Number(req.params.id), req.user);
  if (result.error) return res.status(result.status || 400).json({ success: false, error: result.error });
  res.json({ success: true, ...result, saves: grid.recentSaves() });
});

// GET /api/directory-grid/update-email?report=no-birthdate — who the
// "please check your details" email would reach, and when it last went out.
router.get('/update-email', (req, res) => {
  const result = updateMail.preview({ report: String(req.query.report || '') });
  if (result.error) return res.status(400).json({ success: false, error: result.error });
  res.json({ success: true, ...result });
});

// POST /api/directory-grid/update-email { report, note } — send it: to
// everyone in the directory with an email, or only the people on one report.
router.post('/update-email', (req, res) => {
  const { report, note } = req.body || {};
  const result = updateMail.sendUpdateRequest({ report: String(report || ''), note }, req.user);
  if (result.error) return res.status(400).json({ success: false, error: result.error });
  res.json({ success: true, ...result });
});

// PUT/DELETE /api/directory-grid/waivers { id, report, reason } — mark a
// person not applicable on one report, or take the mark off.
router.put('/waivers', (req, res) => {
  const { id, report, reason } = req.body || {};
  const result = grid.setWaiver(Number(id), String(report || ''), reason, req.user);
  if (result.error) return res.status(result.status || 400).json({ success: false, error: result.error });
  res.json({ success: true, row: result.row });
});

router.delete('/waivers', (req, res) => {
  const { id, report } = req.body || {};
  const result = grid.clearWaiver(Number(id), String(report || ''), req.user);
  if (result.error) return res.status(result.status || 400).json({ success: false, error: result.error });
  res.json({ success: true, row: result.row });
});

// GET /api/directory-grid/export/:report?variant=1 — one report, or 'all',
// as an Excel workbook. Recorded in the history like the contacts download.
router.get('/export/:report', async (req, res) => {
  const result = grid.exportSheet(req.params.report, { withVariant: req.query.variant === '1' });
  if (result.error) return res.status(400).json({ success: false, error: result.error });
  try {
    const buffer = await xlsx.writeWorkbook({ sheets: [result.sheet] });
    const date = new Date().toISOString().slice(0, 10);
    actionLog.record(req.user, {
      area: 'directory', action: 'other', entity: 'member list',
      summary: `Downloaded the directory grid: ${result.title} (${result.count} ${result.count === 1 ? 'person' : 'people'})`,
    });
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="Capshaw directory ${result.title.replace(/[^A-Za-z0-9 ]+/g, '')} ${date}.xlsx"`,
      'Cache-Control': 'no-store',
    });
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ success: false, error: `The workbook could not be made: ${err.message}` });
  }
});

module.exports = router;
