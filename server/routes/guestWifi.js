// ─── Capshaw_Members welcome page ────────────────────────────────────────────────
//
// The page a guest's phone opens after joining Capshaw_Members, served for
// UniFi's "External Portal Server" sign-in. UniFi sends the phone to
//
//   /guest/s/<site>/?id=<device mac>&ap=<ap mac>&ssid=<network>&url=<where it was going>
//
// The page shows the Philippians 4:8 line, a box to agree to use the network
// kindly and a Connect button. Connect posts back here and lib/guestWifi.js
// asks the console to let that device on.
//
// It is plain server-rendered HTML with no script: a phone's sign-in sheet is
// a cut-down browser, and the page has to work in it before the phone is
// online. It sits outside /api, so nobody has to be signed in to the portal.

const express = require('express');
const { authorizeGuest, normaliseMac, GuestWifiError } = require('../lib/guestWifi');
const { requireTrustedOrigin } = require('../middleware/csrf');
const rateLimit = require('express-rate-limit');

// The open, portal-gated network. UniFi names the network it came from in
// `ssid`; this is only the fallback when it does not.
const NETWORK_NAME = 'Capshaw_Members';

// A WiFi network name is at most 32 bytes; anything else is not one.
function networkName(value) {
  if (typeof value !== 'string') return NETWORK_NAME;
  const v = value.trim();
  return v && v.length <= 32 && !/[\u0000-\u001f]/.test(v) ? v : NETWORK_NAME;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

const STYLE = `
*{box-sizing:border-box;min-width:0}
body{margin:0;background:#f9f6f0;color:#1f2937;font:16px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px 16px;position:relative;overflow-x:hidden}
h1,h2{font-family:Georgia,"Times New Roman",serif;line-height:1.15;margin:0}
.arcs{position:fixed;left:0;right:0;bottom:0;width:100%;height:44%;pointer-events:none;z-index:-1}
.ssid{background:#fff;border:1px solid #e5e7eb;color:#4b5563;border-radius:99px;padding:5px 14px;font-size:13px;margin-bottom:22px}
.ssid b{color:#1a2744}
.brand{text-align:center;margin-bottom:22px}
.tile{width:60px;height:60px;background:#1a2744;border-radius:16px;display:grid;place-items:center;margin:0 auto 12px}
.tile svg{width:36px;height:36px}
.brand h2{font-size:23px;color:#1a2744}
.brand p{margin:3px 0 0;color:#6b7280;font-size:14px}
.card{background:#fff;border:1px solid #f3f4f6;border-radius:16px;box-shadow:0 10px 15px -3px rgb(0 0 0/.1),0 4px 6px -4px rgb(0 0 0/.1);width:min(380px,100%);padding:28px 24px 22px}
.card h1{font-size:clamp(24px,6.4vw,28px);color:#1a2744;text-align:center;padding-bottom:12px;border-bottom:2px solid #c9a84c;margin-bottom:8px}
.ref{text-align:center;color:#9ca3af;font-size:13px;margin:0 0 18px}
.card p{text-align:center;color:#4b5563;margin:12px 0 0}
.tos{display:flex;gap:10px;align-items:center;border:1px solid #e5e7eb;border-radius:12px;padding:12px;font-size:15px;color:#4b5563;margin:0 0 14px;cursor:pointer}
.tos input{width:22px;height:22px;accent-color:#1a2744;flex:none;margin:0}
.go{width:100%;min-height:48px;border:0;border-radius:8px;background:#1a2744;color:#fff;font:inherit;font-weight:600;cursor:pointer}
.go:focus-visible,.tos input:focus-visible{outline:3px solid #c9a84c;outline-offset:3px}
.error{color:#b42318;text-align:center;font-size:14px;margin:0 0 12px}
.foot{text-align:center;color:#9ca3af;font-size:12px;margin-top:18px}
a{color:#8a6d1f}
`;

const ARCS = '<svg class="arcs" viewBox="0 0 1000 460" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><g fill="none" stroke="#c9a84c" stroke-linecap="round" stroke-width="10"><path d="M260 460 A240 240 0 0 1 740 460" opacity=".32"/><path d="M140 460 A360 360 0 0 1 860 460" opacity=".2"/><path d="M20 460 A480 480 0 0 1 980 460" opacity=".1"/></g></svg>';

const TILE = '<div class="tile"><svg viewBox="0 0 24 24" fill="none" stroke="#c9a84c" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M2.5 9.5a14 14 0 0 1 19 0"/><path d="M5.5 12.8a9.5 9.5 0 0 1 13 0"/><path d="M8.6 16a5 5 0 0 1 6.8 0"/><circle cx="12" cy="19.2" r="1.1" fill="#c9a84c" stroke="none"/></svg></div>';

function page(title, cardHtml, ssid = NETWORK_NAME) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
${ARCS}
<div class="ssid">Joined: <b>${escapeHtml(ssid)}</b></div>
<div class="brand">${TILE}<h2>Capshaw church of Christ</h2><p>Guest WiFi</p></div>
<div class="card">${cardHtml}</div>
<div class="foot">capshawchurch.org</div>
</body>
</html>`;
}

function welcomePage({ mac, ssid = NETWORK_NAME, error }) {
  return page(`${ssid} welcome`, `
<h1>Whatsoever things are pure, lovely and of good report, browse on these things.</h1>
<div class="ref">Philippians 4:8, loosely</div>
<form method="post" action="/guest/connect">
${error ? `<div class="error" role="alert">${escapeHtml(error)}</div>` : ''}
<input type="hidden" name="id" value="${escapeHtml(mac || '')}">
<input type="hidden" name="ssid" value="${escapeHtml(ssid)}">
<label class="tos"><input type="checkbox" name="agree" value="yes" required><span>I agree to use this network kindly.</span></label>
<button class="go" type="submit">Connect</button>
</form>`, ssid);
}

function connectedPage(ssid = NETWORK_NAME) {
  return page(`${ssid}: connected`, `
<h1>You&rsquo;re connected.</h1>
<p>Welcome to Capshaw. Enjoy your visit.</p>`, ssid);
}

function send(res, status, html) {
  // Never cached: the page carries a device's address, and a sign-in sheet
  // that shows yesterday's answer helps nobody.
  res.set('Cache-Control', 'no-store');
  res.status(status).type('html').send(html);
}

function createGuestWifiRouter({ allowedOrigins }) {
  const router = express.Router();

  // Every guest arrives from the church's one public address, so this is a
  // ceiling for the whole building, not per person: high enough for a full
  // Sunday, low enough to stop a loop hammering the console.
  const connectLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => send(res, 429, welcomePage({
      mac: '',
      error: 'Too many tries just now. Please wait a few minutes and try again.',
    })),
  });

  const showWelcome = (req, res) => {
    send(res, 200, welcomePage({ mac: normaliseMac(req.query.id) || '', ssid: networkName(req.query.ssid) }));
  };

  // UniFi's address for the page (the site name is ignored: there is one), and
  // a short one for checking how it looks.
  router.get('/s/:site', showWelcome);
  router.get('/', showWelcome);

  router.post(
    '/connect',
    connectLimit,
    requireTrustedOrigin(allowedOrigins),
    express.urlencoded({ extended: false, limit: '2kb' }),
    async (req, res) => {
      const body = req.body || {};
      const mac = normaliseMac(body.id);
      const ssid = networkName(body.ssid);
      if (body.agree !== 'yes') {
        return send(res, 400, welcomePage({ mac, ssid, error: 'Please tick the box to agree, then tap Connect.' }));
      }
      if (!mac) {
        return send(res, 400, welcomePage({
          mac: '',
          ssid,
          error: `This page needs to be opened from the ${ssid} sign-in screen. Forget the network, join it again and try once more.`,
        }));
      }
      try {
        await authorizeGuest(mac);
        return send(res, 200, connectedPage(ssid));
      } catch (err) {
        if (!(err instanceof GuestWifiError)) throw err;
        console.warn(`[guestWifi] Could not let a guest on: ${err.message}`);
        const notReady = err.code === 'not_configured';
        return send(res, notReady ? 503 : 502, welcomePage({
          mac,
          ssid,
          error: notReady
            ? 'Guest WiFi sign-in is not switched on yet. Please ask someone at the welcome desk.'
            : 'Something went wrong letting you on. Please try again in a moment, or ask someone at the welcome desk.',
        }));
      }
    }
  );

  return router;
}

module.exports = { createGuestWifiRouter, welcomePage, escapeHtml };
