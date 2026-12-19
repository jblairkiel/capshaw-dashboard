const express = require('express');
const router  = express.Router();

const docs = require('../lib/howItWorks');
const faq  = require('../lib/faq');
const { renderHowItWorks } = require('../lib/howItWorksPdf');

// ─── How It Works ─────────────────────────────────────────────────────────────
//
// The portal's documentation (server/lib/howItWorks.js), for the page and as
// a PDF, and the FAQ's beside it. Everybody signed in reads the sections for everyone; the admin
// sections are only ever sent to an admin.

router.get('/', (req, res) => {
  const sections = docs.sectionsFor(req.user);
  res.json({ success: true, admin: docs.isAdmin(req.user), menus: docs.menusFor(sections), sections });
});

// The FAQ's tab (server/lib/faq.js): the questions for admins go to admins only.
router.get('/faq', (req, res) => {
  const faqs = faq.faqsFor(req.user);
  res.json({ success: true, admin: faq.isAdmin(req.user), topics: faq.topicsFor(faqs), faqs });
});

router.get('/pdf', async (req, res) => {
  const admin = docs.isAdmin(req.user);
  try {
    const sections = docs.sectionsFor(req.user);
    const pdf = await renderHowItWorks({ sections, menus: docs.menusFor(sections), admin });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="capshaw-how-it-works${admin ? '-admin' : ''}.pdf"`);
    res.send(pdf);
  } catch (err) {
    console.error('[how-it-works] could not build the PDF:', err.message);
    res.status(500).json({ success: false, error: 'The PDF could not be built. Please try again.' });
  }
});

module.exports = router;
