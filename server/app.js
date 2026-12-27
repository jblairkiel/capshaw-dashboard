// Builds the Express app: every piece of request handling lives here, with
// nothing that calls .listen() or touches the process lifecycle. That split
// is what lets a test spin the whole thing up with supertest instead of only
// being able to exercise one router in isolation.
const express  = require('express');
const helmet   = require('helmet');
const cors     = require('cors');
const path     = require('path');
const session  = require('express-session');
const passport = require('passport');

const { router: scraperRoutes }  = require('./routes/scraper');
const documentRoutes             = require('./routes/documents');
const bibleClassRoutes           = require('./routes/bibleClass');
const gameQuestionRoutes         = require('./routes/gameQuestions');
const lessonPlannerRoutes        = require('./routes/lessonPlanner');
const announcementRoutes         = require('./routes/announcements');
const authRoutes                 = require('./routes/auth');
const welcomeRoutes              = require('./routes/welcome');
const bibleQuizRoutes            = require('./routes/bibleQuiz');
const jeopardyRoutes             = require('./routes/jeopardy');
const songRoutes                 = require('./routes/songTracker');
const worshipRoutes              = require('./routes/worship');
const howItWorksRoutes          = require('./routes/howItWorks');
const profileRoutes              = require('./routes/profile');
const workRoutes                 = require('./routes/work');
const directoryGridRoutes        = require('./routes/directoryGrid');
const memberMapRoutes            = require('./routes/memberMap');
const workflowRoutes             = require('./routes/workflows');
const mailRoutes                 = require('./routes/mailGroups');
const emailRoutes                = require('./routes/emails');
const recordKeepingRoutes        = require('./routes/recordKeeping');
const livestreamRoutes           = require('./routes/livestreams');
const adminRoutes                = require('./routes/admin');
const recordRoutes               = require('./routes/records');
const servingRoutes              = require('./routes/serving');
const visitorRoutes              = require('./routes/visitors');
const leadershipRoutes           = require('./routes/leadership');
const bulletinRoutes             = require('./routes/bulletin');
const groupRoutes                = require('./routes/groups');
const commentRoutes              = require('./routes/comments');
const notificationRoutes         = require('./routes/notifications');
const pushRoutes                 = require('./routes/push');
const bugReportRoutes            = require('./routes/bugReports');
const memberMatchRoutes          = require('./routes/memberMatch');
const contributionRoutes         = require('./routes/contributions');
const memberAttendanceRoutes     = require('./routes/memberAttendance');
const participationRoutes        = require('./routes/participation');
const mailDeliveryRoutes         = require('./routes/mailDelivery');
const signupRoutes               = require('./routes/signups');
const communionPrepRoutes        = require('./routes/communionPrep');
const rotationRoutes             = require('./routes/rotations');
const myWeekRoutes               = require('./routes/myWeek');
const memoryVerseRoutes          = require('./routes/memoryVerses');
const householdAddressRoutes     = require('./routes/householdAddress');
const { createGuestWifiRouter }  = require('./routes/guestWifi');
const paths                      = require('./lib/paths');
const { requireSiteAuth, limitPending } = require('./middleware/auth');
const { emptyBody } = require('./middleware/emptyBody');
const { applyImpersonation }     = require('./middleware/impersonation');
const { noteVisits }             = require('./lib/portalUsage');
const usageRoutes                = require('./routes/usage');
const tourRoutes                 = require('./routes/tour');
const reportRoutes               = require('./routes/reports');
const { requireTrustedOrigin }   = require('./middleware/csrf');
const rateLimit                  = require('express-rate-limit');
const { SqliteSessionStore }     = require('./lib/sessionStore');
const { sessionLifetime, IDLE_MS } = require('./middleware/sessionLifetime');

// TRUST_PROXY: unset → one hop in production, none elsewhere; "false"/"0" →
// trust nothing; a number → that many hops; anything else is handed to
// Express as is (an address, a subnet, "loopback", a comma-separated list).
function parseTrustProxy(value, isProd) {
  if (value === undefined || value === '') return isProd ? 1 : false;
  const v = String(value).trim();
  if (v === 'false' || v === '0') return false;
  if (v === 'true') return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

function createApp() {
  const isProd = process.env.NODE_ENV === 'production';

  // A session cookie signed with a secret anyone can read in the source
  // history is no better than no signature at all — refuse to boot into
  // production with the fallback rather than serve real sessions under it.
  const sessionSecret = process.env.SESSION_SECRET || 'dev-secret-change-in-production';
  if (isProd && !process.env.SESSION_SECRET) {
    throw new Error(
      'SESSION_SECRET is not set. Refusing to start in production with the ' +
      'well-known development fallback secret — set SESSION_SECRET in the ' +
      'environment before deploying.'
    );
  }

  const app = express();

  // Every directory this installation writes to, made if it is not there yet:
  // a fresh volume should not need anybody to mkdir before the app will start.
  paths.ensure();

  // Trust the one nginx in front of us, so req.protocol, req.ip and secure
  // cookies describe the visitor rather than the proxy. That only holds if
  // nginx *sets* X-Forwarded-For to the address it saw (deploy/nginx/
  // capshaw.conf): without it every visitor arrives as nginx and shares one
  // sign-in rate limit, and a header the visitor typed is passed through
  // untouched and believed. TRUST_PROXY overrides the hop count (or takes any
  // value Express accepts, e.g. "loopback") for a different arrangement.
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY, isProd);
  if (trustProxy !== false) app.set('trust proxy', trustProxy);

  // Standard hardening headers (CSP, X-Content-Type-Options, no X-Powered-By,
  // etc). The app has no cross-origin scripts, fonts, or images to allow, so
  // helmet's own defaults — same-origin everything — already fit; only the
  // cross-origin embedder policy is switched off, since this app never needs
  // it and it has caused unrelated grief loading third-party OAuth redirects
  // in other apps.
  app.use(helmet({ crossOriginEmbedderPolicy: false }));

  const allowedOrigins = isProd
    ? ['https://capshaw.jblairkiel.com']
    : ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:5175'];

  app.use(cors({ origin: allowedOrigins, credentials: true }));
  app.use(express.json());
  app.use(emptyBody);

  // Sessions are rows in the database, not entries in this process's memory,
  // so a member stays signed in across a restart or a deploy.
  const sessionStore = new SqliteSessionStore(require('./db'));

  // `rolling` re-sends the cookie on every response, so each visit renews the
  // sign-in. How long it then lasts (idle and absolute limits, and the shorter
  // limit for admins) is set per request by middleware/sessionLifetime.js; the
  // maxAge here only covers the moment before that runs.
  app.use(session({
    store: sessionStore,
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      maxAge: IDLE_MS.member,
    },
  }));
  app.use(passport.initialize());
  app.use(passport.session());
  app.use(sessionLifetime);

  // A ceiling on the whole authenticated surface, well above real usage —
  // the per-endpoint limits in routes/auth.js exist to slow down password
  // guessing specifically; this one just caps a flood before it does any
  // real work.
  const apiRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 600,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many requests. Please wait a few minutes and try again.' },
  });

  // Nothing under /api is readable until you have signed in — only the sign-in
  // flow itself and the health check stay open. requireTrustedOrigin runs
  // first so a cross-site page riding the visitor's session cookie is
  // rejected before it ever reaches a route that trusts that session.
  //
  // applyImpersonation comes last in the chain, and only here: an admin viewing
  // the portal as a member has their own account in the session, and every API
  // request below this line is answered as the member instead. It reads the
  // borrowed account from the database, so it sits behind the rate limit rather
  // than above it — and under /api rather than on every request, since a static
  // asset has no use for it.
  //
  // limitPending follows it, so it judges whoever the request is answered as:
  // an account still waiting for approval reaches only the sign-in routes and
  // the page that tells it who to contact.
  // Apple posts its sign-in answer from its own site (routes/auth.js), so that
  // one origin may reach that one path.
  const originExceptions = { '/auth/apple/callback': ['https://appleid.apple.com'] };
  app.use('/api', apiRateLimit, requireTrustedOrigin(allowedOrigins, { exceptions: originExceptions }), requireSiteAuth, applyImpersonation, limitPending);
  // Who used the portal today, for the weekly reports (lib/portalUsage.js).
  app.use('/api', noteVisits);
  app.use('/api/usage', usageRoutes);
  app.use('/api/reports', reportRoutes);

  app.use('/api/auth', authRoutes);
  app.use('/api/welcome', welcomeRoutes);
  app.use('/api/tour',    tourRoutes);
  app.use('/api/scraper', scraperRoutes);
  app.use('/api/members', scraperRoutes);
  app.use('/api/documents',    documentRoutes);
  app.use('/api/bible-class',  bibleClassRoutes);
  app.use('/api/game-questions',  gameQuestionRoutes);
  app.use('/api/bible-quiz',      bibleQuizRoutes);
  app.use('/api/jeopardy',        jeopardyRoutes);
  app.use('/api/lesson-planner',  lessonPlannerRoutes);
  app.use('/api/announcements',   announcementRoutes);
  app.use('/api/songs',           songRoutes);
  app.use('/api/worship',         worshipRoutes);
  app.use('/api/how-it-works',    howItWorksRoutes);
  app.use('/api/admin',           adminRoutes);
  app.use('/api/profile',         profileRoutes);
  app.use('/api/work',            workRoutes);
  app.use('/api/directory-grid',  directoryGridRoutes);
  app.use('/api/member-map',      memberMapRoutes);
  app.use('/api/household-address', householdAddressRoutes);
  app.use('/api/workflows',       workflowRoutes);
  app.use('/api/mail',            mailRoutes);
  app.use('/api/emails',          emailRoutes);
  app.use('/api/record-keeping',  recordKeepingRoutes);
  app.use('/api/livestreams',     livestreamRoutes);
  app.use('/api/records',         recordRoutes);
  app.use('/api/serving',         servingRoutes);
  app.use('/api/visitors',        visitorRoutes);
  app.use('/api/leadership',      leadershipRoutes);
  app.use('/api/bulletin',        bulletinRoutes);
  app.use('/api/groups',          groupRoutes);
  app.use('/api/comments',        commentRoutes);
  app.use('/api/notifications',   notificationRoutes);
  app.use('/api/push',            pushRoutes);
  app.use('/api/bug-reports',     bugReportRoutes);
  app.use('/api/member-match',    memberMatchRoutes);
  app.use('/api/contributions',   contributionRoutes);
  app.use('/api/member-attendance', memberAttendanceRoutes);
  app.use('/api/participation',   participationRoutes);
  app.use('/api/mail-delivery',   mailDeliveryRoutes);
  app.use('/api/signups',         signupRoutes);
  app.use('/api/communion-prep',  communionPrepRoutes);
  app.use('/api/rotations',       rotationRoutes);
  app.use('/api/my-week',         myWeekRoutes);
  app.use('/api/memory-verses',   memoryVerseRoutes);

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // The Capshaw_Members welcome page that UniFi sends guests to before they are
  // online (routes/guestWifi.js). Outside /api on purpose: a guest has no
  // portal account, and the page is plain HTML rather than the React app.
  app.use('/guest', createGuestWifiRouter({ allowedOrigins }));

  // Serve React build in production
  if (isProd) {
    const clientDist = path.join(__dirname, '../client/dist');
    // A single page load pulls in a dozen-plus asset requests, so this
    // ceiling sits far above the API's — it's still a cap on a flood of
    // disk reads, not a limit a real visitor could ever hit.
    const staticRateLimit = rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 3000,
      standardHeaders: true,
      legacyHeaders: false,
      message: { success: false, error: 'Too many requests. Please wait a few minutes and try again.' },
    });
    // The built scripts and styles carry a fingerprint of their contents in
    // their names, so a name never changes meaning: phones may keep them for
    // a year without asking again. A name that is not there (an old page file
    // a tab open since the last release asks for) is a plain 404 rather than
    // the portal's page, so the app can tell it failed and offer a reload.
    app.use('/assets', staticRateLimit, express.static(path.join(clientDist, 'assets'), {
      immutable: true,
      maxAge: '365d',
      fallthrough: false,
    }));
    // The phone notifications worker (client/public/sw.js) has to be checked
    // for a new version on every visit, so it is never cached.
    app.get('/sw.js', staticRateLimit, (req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDist, 'sw.js'));
    });
    app.use(staticRateLimit, express.static(clientDist));
    // The privacy policy and terms of service (client/public/*.html), at the
    // short addresses given to Google and Facebook. They are public, like
    // every static file.
    for (const page of ['privacy', 'terms']) {
      app.get(`/${page}`, staticRateLimit, (req, res) => {
        res.sendFile(path.join(clientDist, `${page}.html`));
      });
    }
    app.get('/{*splat}', staticRateLimit, (req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}

module.exports = { createApp, parseTrustProxy };
