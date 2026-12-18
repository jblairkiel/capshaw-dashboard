// ─── How long a sign-in lasts ─────────────────────────────────────────────────
//
// A sign-in used to end exactly seven days after it began, however often the
// member came back, so somebody who opened the portal every day was still sent
// to the sign-in page once a week. Now each visit renews it:
//
//   · Idle limit. A member stays signed in until they go IDLE_MS.member
//     without opening the portal. An admin's limit is shorter (IDLE_MS.admin):
//     an admin account sees every record and can view the portal as any member,
//     so a forgotten admin session on a shared computer is worth more to the
//     wrong person.
//   · Absolute limit. However active, everybody signs in afresh MAX_AGE_MS
//     after they last did. A cookie somebody copied cannot be kept alive
//     forever just by using it.
//
// express-session's `rolling` option (app.js) re-sends the cookie with every
// response, so the browser's copy moves forward with the database row. This
// middleware decides how far forward: it sets the cookie's maxAge on each
// request to the idle limit for the account, but never past the absolute
// limit, so the cookie and the row both end the moment the sign-in does.
//
// It runs right after passport, before applyImpersonation, so req.user is the
// account actually signed in. An admin viewing the portal as a member keeps
// the admin's limits.

const DAY_MS = 24 * 60 * 60 * 1000;

const IDLE_MS = {
  member: 30 * DAY_MS,
  admin:  7 * DAY_MS,
};

const MAX_AGE_MS = 90 * DAY_MS;

function idleLimitFor(user) {
  return user?.role === 'admin' ? IDLE_MS.admin : IDLE_MS.member;
}

// Stamps a sign-in that has no start time yet with now, and sets the cookie's
// lifetime for the next stretch. Returns false when the absolute limit has
// already passed, meaning the session must end. Safe to call more than once.
function applySessionLifetime(req, now = Date.now()) {
  const sess = req.session;
  if (!sess || !req.user) return true;

  // Sessions from before this change carry no start time; their clock starts
  // at their next visit.
  if (!Number.isFinite(sess.signedInAt)) sess.signedInAt = now;

  const remaining = sess.signedInAt + MAX_AGE_MS - now;
  if (remaining <= 0) return false;

  sess.cookie.maxAge = Math.min(idleLimitFor(req.user), remaining);
  return true;
}

// The middleware. A session past its absolute limit is removed from the store
// and the request carries on as signed out, so the usual 401 sends the member
// to the sign-in page.
function sessionLifetime(req, res, next) {
  if (applySessionLifetime(req)) return next();
  req.user = null;
  req.session.destroy(err => {
    if (err) console.error('[sessions] Ending an expired sign-in failed:', err.message);
    next();
  });
}

module.exports = { sessionLifetime, applySessionLifetime, idleLimitFor, IDLE_MS, MAX_AGE_MS };
