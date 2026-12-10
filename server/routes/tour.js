// ─── The welcome tour ─────────────────────────────────────────────────────────
// What the portal asks and tells about the tour (lib/memberTour.js). Every
// write answers quickly and never gets in the member's way: the tour itself
// runs in the browser, and these only keep the record of it. An admin viewing
// as a member is answered as if it were saved, and nothing is.
//
//   GET  /api/tour/state                 should the tour be offered now?
//   POST /api/tour/prompt                it was offered
//   POST /api/tour/postpone              "Not now"
//   POST /api/tour/decline               "No thanks"
//   POST /api/tour/runs                  a run starts → { runId }
//   POST /api/tour/runs/:id/step         time on a step, or arriving at one
//   POST /api/tour/runs/:id/finish       it ended, finished or not
//   POST /api/tour/runs/:id/resume       they carried on with a run left open
//   GET  /api/tour/report                Admin → Welcome Tour
//   POST /api/tour/report/:userId/again  an admin offers it to somebody again
const express = require('express');
const router  = express.Router();
const tour    = require('../lib/memberTour');
const actionLog = require('../lib/actionLog');
const { requireApproved, requireAdmin } = require('../middleware/auth');

router.use(requireApproved);

// An admin viewing as somebody is not them (middleware/impersonation.js marks
// req.user with impersonatedBy, which lib/memberTour.js never counts).
const member = req => (req.impersonator && !req.user?.impersonatedBy ? { ...req.user, impersonatedBy: req.impersonator } : req.user);

function quietly(fn) {
  return (req, res) => {
    try { fn(req, res); } catch (err) {
      console.error('[tour] could not record:', err.message);
      if (!res.headersSent) res.json({ success: true, saved: false });
    }
  };
}

router.get('/state', (req, res) => {
  res.json({ success: true, tour: tour.stateFor(member(req)) });
});

router.post('/prompt', quietly((req, res) => res.json({ success: true, saved: tour.markPrompted(member(req)) })));
router.post('/postpone', quietly((req, res) => res.json({ success: true, saved: tour.postpone(member(req)) })));
router.post('/decline', quietly((req, res) => res.json({ success: true, saved: tour.decline(member(req)) })));

router.post('/runs', quietly((req, res) => {
  const run = tour.startRun(member(req), req.body || {});
  res.json({ success: true, saved: !!run, runId: run?.id ?? null, kind: run?.kind ?? null });
}));

router.post('/runs/:id/step', quietly((req, res) => {
  res.json({ success: true, saved: tour.recordStep(member(req), req.params.id, req.body || {}) });
}));

router.post('/runs/:id/finish', quietly((req, res) => {
  res.json({ success: true, saved: tour.finishRun(member(req), req.params.id, req.body || {}) });
}));

router.post('/runs/:id/resume', quietly((req, res) => {
  res.json({ success: true, saved: tour.resumeRun(member(req), req.params.id) });
}));

router.get('/report', requireAdmin, (req, res) => {
  res.json({ success: true, report: tour.report() });
});

router.post('/report/:userId/again', requireAdmin, (req, res) => {
  const user = tour.offerAgain(req.user, req.params.userId);
  if (!user) return res.status(404).json({ success: false, error: 'No approved account by that id' });
  actionLog.record(req.user, {
    area: 'accounts', action: 'update', entity: 'welcome tour', entityId: user.id,
    summary: `Offered the welcome tour to ${user.name} again`,
  });
  res.json({ success: true });
});

module.exports = router;
