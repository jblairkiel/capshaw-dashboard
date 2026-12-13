// The backup command (server/tools/backup.js), with the archive work itself
// (lib/backup.js, tested in backup.test.js) stood in for: what each command
// asks for, what it reports and where, the exit code it ends with, and that
// verify keeps row counts out of the log unless --counts is given. Nothing is
// read from or written to the real data directory.
jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('../lib/paths', () => ({ dataDir: '/srv/capshaw/data' }));
jest.mock('../lib/backup', () => ({
  createBackup: jest.fn(),
  verifyBackup: jest.fn(),
  restoreBackup: jest.fn(),
}));

const backup = require('../lib/backup');

const MANIFEST = {
  createdAt: '2026-11-08T03:00:00.000Z',
  database: { bytes: 2048 * 1024, integrity: 'ok', tables: { users: 41, directory: 230 } },
  included: { database: { files: 1, bytes: 2048 * 1024 }, photos: { files: 12, bytes: 512 * 1024 } },
};

const ORIGINAL_ARGV = process.argv;
let lines;
let exit;

beforeEach(() => {
  jest.clearAllMocks();
  lines = [];
  jest.spyOn(console, 'error').mockImplementation((...args) => lines.push(args.join(' ')));
  exit = jest.spyOn(process, 'exit').mockImplementation(() => {});
});

afterEach(() => {
  process.argv = ORIGINAL_ARGV;
  jest.restoreAllMocks();
});

// Runs the command as `node server/tools/backup.js ...args` and waits for it to
// call process.exit.
async function run(...args) {
  process.argv = ['node', 'server/tools/backup.js', ...args];
  jest.isolateModules(() => { require('../tools/backup'); });
  for (let i = 0; i < 20 && !exit.mock.calls.length; i++) await new Promise(r => setImmediate(r));
  expect(exit).toHaveBeenCalledTimes(1);
  return exit.mock.calls[0][0];
}

const output = () => lines.join('\n');

describe('usage', () => {
  test.each([
    [[]],
    [['create']],
    [['explode', 'x.tar.gz']],
  ])('%j prints how to use it and exits 2', async args => {
    expect(await run(...args)).toBe(2);
    expect(output()).toMatch(/^usage: backup\.js create <archive\|->/);
    expect(backup.createBackup).not.toHaveBeenCalled();
  });
});

describe('create', () => {
  test('writes the archive and reports sizes, never row counts by default', async () => {
    backup.createBackup.mockResolvedValue(MANIFEST);
    expect(await run('create', '/tmp/nightly.tar.gz')).toBe(0);
    expect(backup.createBackup).toHaveBeenCalledWith({ out: '/tmp/nightly.tar.gz' });
    expect(lines).toEqual([
      'Backing up /srv/capshaw/data',
      '  taken     2026-11-08T03:00:00.000Z',
      '  database  2048 KiB, 2 tables, integrity ok',
      '  database          1 file(s), 2048 KiB',
      '  photos            12 file(s), 512 KiB',
      'Backup written to /tmp/nightly.tar.gz',
    ]);
    expect(output()).not.toContain('users: 41');
  });

  test('"-" writes to stdout, and --counts lists each table', async () => {
    backup.createBackup.mockResolvedValue(MANIFEST);
    expect(await run('create', '-', '--counts')).toBe(0);
    expect(backup.createBackup).toHaveBeenCalledWith({ out: '-' });
    expect(lines).toContain('            users: 41');
    expect(lines).toContain('            directory: 230');
    expect(lines.at(-1)).toBe('Backup written to stdout');
  });

  test('a failure is reported with the command and exits 1', async () => {
    backup.createBackup.mockRejectedValue(new Error('disk full'));
    expect(await run('create', '/tmp/x.tar.gz')).toBe(1);
    expect(lines.at(-1)).toBe('backup create failed: disk full');
  });
});

describe('verify', () => {
  test('reports the backup sound, using the tables it found in the archive', async () => {
    backup.verifyBackup.mockResolvedValue({ manifest: MANIFEST, tables: { users: 41, directory: 230, photos: 0 } });
    expect(await run('verify', '/tmp/x.tar.gz')).toBe(0);
    expect(backup.verifyBackup).toHaveBeenCalledWith('/tmp/x.tar.gz');
    expect(lines[0]).toBe('Backup is sound:');
    expect(lines).toContain('  database  2048 KiB, 3 tables, integrity ok');
    expect(output()).not.toMatch(/users: \d/);
  });

  test('--quiet is one line', async () => {
    backup.verifyBackup.mockResolvedValue({ manifest: MANIFEST, tables: { users: 41 } });
    expect(await run('verify', '-', '--quiet')).toBe(0);
    expect(lines).toEqual(['Verified: checksum matches, integrity ok, 1 tables']);
  });

  test('--counts adds each table\'s rows', async () => {
    backup.verifyBackup.mockResolvedValue({ manifest: MANIFEST, tables: { users: 41 } });
    await run('verify', '-', '--counts');
    expect(lines).toContain('            users: 41');
  });

  test('a backup that does not check out exits 1 with the reason', async () => {
    backup.verifyBackup.mockRejectedValue(new Error('checksum mismatch'));
    expect(await run('verify', '/tmp/x.tar.gz')).toBe(1);
    expect(lines).toEqual(['backup verify failed: checksum mismatch']);
  });
});

describe('restore', () => {
  test('refuses without --yes, and touches nothing', async () => {
    expect(await run('restore', '/tmp/x.tar.gz')).toBe(2);
    expect(backup.restoreBackup).not.toHaveBeenCalled();
    expect(lines[0]).toBe('restore replaces the live database. Stop the app first, then pass --yes.');
  });

  test('with --yes, restores and says where what it replaced was put', async () => {
    backup.restoreBackup.mockResolvedValue({ manifest: MANIFEST, aside: '/srv/capshaw/data.before-restore', movedAside: ['database', 'photos'] });
    expect(await run('restore', '/tmp/x.tar.gz', '--yes')).toBe(0);
    expect(backup.restoreBackup).toHaveBeenCalledWith('/tmp/x.tar.gz');
    expect(lines).toEqual([
      'Restoring into /srv/capshaw/data',
      '  restored the backup taken 2026-11-08T03:00:00.000Z: database, photos',
      'What it replaced (database, photos) is in /srv/capshaw/data.before-restore',
      'Restore complete.',
    ]);
  });

  test('onto an empty installation there is nothing set aside to mention', async () => {
    backup.restoreBackup.mockResolvedValue({ manifest: MANIFEST, aside: null, movedAside: [] });
    expect(await run('restore', '-', '--yes')).toBe(0);
    expect(output()).not.toContain('What it replaced');
  });
});
