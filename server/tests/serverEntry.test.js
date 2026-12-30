// The process entry point (server/index.js), with everything it starts stood
// in for: it builds the app and listens on PORT (3001 by default), reports any
// workflow definition problem, scrapes at once only when there is no cached
// data, then every four hours; drains the mail outbox every five minutes; and
// runs each reminder once on start and every fifteen minutes, a failure in one
// being logged without stopping the others. No port is opened and no real
// data is touched: app.listen is a stand-in.
jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('../app', () => ({ createApp: jest.fn() }));
jest.mock('../routes/scraper', () => ({ runUpdate: jest.fn(), readData: jest.fn() }));
jest.mock('../workflows/definitions', () => ({ validateDefinitions: jest.fn(() => []) }));
jest.mock('../mail/mailer', () => ({ isRedirecting: jest.fn(() => false), config: jest.fn(() => ({})), drainOutbox: jest.fn(), recoverInterrupted: jest.fn(() => 0) }));
jest.mock('../mail/records', () => ({ tick: jest.fn() }));
jest.mock('../mail/worshipReminders', () => ({ tick: jest.fn(() => []) }));
jest.mock('../mail/communionPrep', () => ({ tick: jest.fn(() => []) }));
jest.mock('../mail/weeklyReports', () => ({ tick: jest.fn(() => []) }));
jest.mock('../mail/rotations', () => ({ tick: jest.fn(() => []) }));
jest.mock('../mail/myWeek', () => ({ tick: jest.fn(() => []) }));

const { createApp } = require('../app');
const scraper = require('../routes/scraper');
const { validateDefinitions } = require('../workflows/definitions');
const mailer = require('../mail/mailer');
const records = require('../mail/records');
const worship = require('../mail/worshipReminders');
const communion = require('../mail/communionPrep');
const reports = require('../mail/weeklyReports');
const rotations = require('../mail/rotations');
const myWeek = require('../mail/myWeek');

const ORIGINAL_ENV = { ...process.env };
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const TICKS = [records, worship, communion, reports, rotations, myWeek];

let app;
let logged;
let errors;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  logged = [];
  errors = [];
  jest.spyOn(console, 'log').mockImplementation((...a) => logged.push(a.join(' ')));
  jest.spyOn(console, 'error').mockImplementation((...a) => errors.push(a.join(' ')));
  app = { listen: jest.fn() };
  createApp.mockReturnValue(app);
  scraper.readData.mockReturnValue({ cached: true });
  scraper.runUpdate.mockResolvedValue();
  mailer.drainOutbox.mockResolvedValue();
  records.tick.mockReturnValue(null);
  for (const m of TICKS.slice(1)) m.tick.mockReturnValue([]);
  delete process.env.PORT;
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  process.env = { ...ORIGINAL_ENV };
});

// Loads server/index.js afresh and, unless told not to, plays the listen
// callback as if the port had opened.
function start({ listening = true } = {}) {
  jest.isolateModules(() => { require('../index'); });
  if (listening) app.listen.mock.calls[0][1]();
}

const flush = () => Promise.resolve().then(() => Promise.resolve());

test('builds the app and listens on 3001 unless PORT says otherwise', () => {
  start({ listening: false });
  expect(createApp).toHaveBeenCalledTimes(1);
  expect(app.listen).toHaveBeenCalledWith(3001, expect.any(Function));

  app.listen.mockClear();
  process.env.PORT = '8080';
  start({ listening: false });
  expect(app.listen).toHaveBeenCalledWith('8080', expect.any(Function));
  // Nothing runs until the port is open.
  expect(records.tick).not.toHaveBeenCalled();
});

test('each workflow definition problem is reported before it listens', () => {
  validateDefinitions.mockReturnValueOnce(['visitor-follow-up: step "x" has no exit', 'baptism: unknown role']);
  start({ listening: false });
  expect(errors).toEqual([
    '[workflows] definition problem: visitor-follow-up: step "x" has no exit',
    '[workflows] definition problem: baptism: unknown role',
  ]);
});

test('with cached data it does not scrape on start, and scrapes every four hours', async () => {
  start();
  expect(logged[0]).toBe('Capshaw Dashboard API running on http://localhost:3001');
  expect(scraper.runUpdate).not.toHaveBeenCalled();
  jest.advanceTimersByTime(4 * HOUR - 1);
  expect(scraper.runUpdate).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  expect(scraper.runUpdate).toHaveBeenCalledTimes(1);
  expect(logged).toContain('[scraper] Scheduled 4-hour scrape starting…');
  jest.advanceTimersByTime(4 * HOUR);
  expect(scraper.runUpdate).toHaveBeenCalledTimes(2);
});

test('with nothing cached it scrapes at once, and a failed scrape is only logged', async () => {
  scraper.readData.mockReturnValue(null);
  scraper.runUpdate.mockRejectedValueOnce(new Error('site down')).mockRejectedValueOnce(new Error('timed out'));
  start();
  expect(scraper.runUpdate).toHaveBeenCalledTimes(1);
  expect(logged).toContain('[scraper] No cached data — running initial scrape…');
  await flush();
  expect(errors).toContain('[scraper] Initial scrape failed: site down');
  jest.advanceTimersByTime(4 * HOUR);
  await flush();
  expect(errors).toContain('[scraper] Scheduled scrape failed: timed out');
});

test('the outbox is drained every five minutes, a failed sweep only logged', async () => {
  mailer.drainOutbox.mockRejectedValueOnce(new Error('SMTP refused'));
  start();
  expect(mailer.drainOutbox).not.toHaveBeenCalled();
  jest.advanceTimersByTime(5 * MINUTE);
  expect(mailer.drainOutbox).toHaveBeenCalledTimes(1);
  await flush();
  expect(errors).toContain('[mail] sweep failed: SMTP refused');
  jest.advanceTimersByTime(10 * MINUTE);
  expect(mailer.drainOutbox).toHaveBeenCalledTimes(3);
});

test('on start, mail left mid-send is marked failed rather than resent, and that is logged', () => {
  mailer.recoverInterrupted.mockReturnValueOnce(2);
  start();
  expect(mailer.recoverInterrupted).toHaveBeenCalledTimes(1);
  expect(logged).toContain('[mail] 2 message(s) were mid-send when the server stopped; marked failed, not resent');
});

test('in test mail mode it says where all mail is going', () => {
  mailer.isRedirecting.mockReturnValueOnce(true);
  mailer.config.mockReturnValueOnce({ redirectTo: 'tester@example.com' });
  start();
  expect(logged).toContain('[mail] TEST MODE — all mail is redirected to tester@example.com');
});

test('every reminder runs once on start and again every fifteen minutes', () => {
  start();
  for (const m of TICKS) expect(m.tick).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(15 * MINUTE);
  for (const m of TICKS) expect(m.tick).toHaveBeenCalledTimes(2);
  jest.advanceTimersByTime(30 * MINUTE);
  for (const m of TICKS) expect(m.tick).toHaveBeenCalledTimes(4);
});

test('what each reminder sent is logged', () => {
  records.tick.mockReturnValue({ missing: 2, sent: ['a', 'b', 'c'] });
  worship.tick.mockReturnValue([{ kind: 'four-day', leader: 'Ray', service: 'Sunday AM Worship', date: '2026-11-15' }]);
  communion.tick.mockReturnValue([{ name: 'Sam', month: 12, year: 2026 }]);
  reports.tick.mockReturnValue([{ kind: 'summary', week: '2026-11-08', sent: 3 }]);
  rotations.tick.mockReturnValue([{ name: 'Pat', rotation: 'Prayer', date: '2026-11-22' }]);
  myWeek.tick.mockReturnValue([1, 2]);
  start();
  expect(logged).toEqual(expect.arrayContaining([
    '[records] reminder: 2 missing, sent to 3',
    '[worship] four-day reminder to Ray for Sunday AM Worship on 2026-11-15',
    '[communion-prep] reminder to Sam for 12/2026',
    '[reports] summary for the week of 2026-11-08 sent to 3',
    '[rotations] reminder to Pat for Prayer on 2026-11-22',
    '[my-week] sent to 2 member(s)',
  ]));
});

test('a quiet tick logs nothing', () => {
  start();
  expect(logged).toEqual(['Capshaw Dashboard API running on http://localhost:3001']);
});

test('a reminder that throws is logged, and the others still run', () => {
  const boom = msg => () => { throw new Error(msg); };
  records.tick.mockImplementation(boom('records gone'));
  worship.tick.mockImplementation(boom('no leaders'));
  communion.tick.mockImplementation(boom('no months'));
  reports.tick.mockImplementation(boom('pdf failed'));
  rotations.tick.mockImplementation(boom('no turns'));
  myWeek.tick.mockImplementation(boom('no weeks'));
  start();
  expect(errors).toEqual([
    '[records] reminder failed: records gone',
    '[worship] song leader reminder failed: no leaders',
    '[communion-prep] reminder failed: no months',
    '[reports] weekly report failed: pdf failed',
    '[rotations] reminder failed: no turns',
    '[my-week] weekly email failed: no weeks',
  ]);
  // And they keep being tried on the next tick.
  jest.advanceTimersByTime(15 * MINUTE);
  expect(errors).toHaveLength(12);
});
