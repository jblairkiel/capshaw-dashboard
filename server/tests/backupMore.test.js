// More of lib/backup: the refusals (no destination, no database, archives that
// are not ours or not whole), nested folders, a restore across devices, a
// restore into an empty installation, and the stdin/stdout form of the archive
// — that last with tar stood in for, so nothing is written to the test's own
// terminal.
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { EventEmitter } = require('events');
const Database = require('better-sqlite3');
const { createBackup, verifyBackup, restoreBackup } = require('../lib/backup');

function installation(root) {
  const dataDir = path.join(root, 'data');
  const p = {
    dataDir,
    database:        path.join(dataDir, 'bible_questions.db'),
    photos:          path.join(dataDir, 'photos'),
    scrapeCache:     path.join(dataDir, 'members.json'),
    uploads:         path.join(root, 'uploads'),
    screenshots:     path.join(dataDir, 'bug-screenshots'),
    mailAttachments: path.join(dataDir, 'mail-attachments'),
  };
  fs.mkdirSync(p.dataDir, { recursive: true });
  return p;
}

function makeDatabase(file, rows = 3) {
  const db = new Database(file);
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT)');
  const ins = db.prepare('INSERT INTO users (email) VALUES (?)');
  for (let i = 0; i < rows; i++) ins.run(`m${i}@example.org`);
  db.close();
}

// Builds a tar.gz of a hand-made capshaw-backup/ tree, for archives the
// module itself would never write.
function packTree(root, build) {
  const staging = fs.mkdtempSync(path.join(root, 'pack-'));
  const tree = path.join(staging, 'capshaw-backup');
  fs.mkdirSync(tree);
  build(tree);
  const out = path.join(root, `hand-made-${path.basename(staging)}.tar.gz`);
  execFileSync('tar', ['-czf', out, '-C', staging, 'capshaw-backup']);
  return out;
}

let root, paths;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'capshaw-backup-more-'));
  paths = installation(root);
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('createBackup refusals', () => {
  test('with nowhere to write it refuses', async () => {
    await expect(createBackup({ paths })).rejects.toThrow('createBackup needs somewhere to write');
    await expect(createBackup()).rejects.toThrow('createBackup needs somewhere to write');
  });

  test('with no database it refuses, naming where it looked', async () => {
    await expect(createBackup({ out: path.join(root, 'x.tar.gz'), paths }))
      .rejects.toThrow(`No database at ${paths.database}`);
  });

  test("without paths it reads the installation's own, which in a test run has no database yet", async () => {
    await expect(createBackup({ out: path.join(root, 'x.tar.gz') }))
      .rejects.toThrow(`No database at ${process.env.CAPSHAW_DB_FILE}`);
  });
});

describe('what a backup counts', () => {
  test('files in nested folders are counted; other kinds of entry are not', async () => {
    makeDatabase(paths.database);
    fs.mkdirSync(path.join(paths.photos, 'families', 'old'), { recursive: true });
    fs.writeFileSync(path.join(paths.photos, 'top.jpg'), '12345');
    fs.writeFileSync(path.join(paths.photos, 'families', 'a.jpg'), '123');
    fs.writeFileSync(path.join(paths.photos, 'families', 'old', 'b.jpg'), '1');
    // A symlink is neither a file nor a directory to readdir's dirent.
    fs.symlinkSync(path.join(paths.photos, 'top.jpg'), path.join(paths.photos, 'link.jpg'));

    const manifest = await createBackup({ out: path.join(root, 'b.tar.gz'), paths });
    expect(manifest.included.photos).toEqual({ files: 3, bytes: 9 });
    expect(manifest.database.tables).toEqual({ users: 3 });
  });
});

describe('verifyBackup refusals', () => {
  test('an archive with no manifest is not ours', async () => {
    const archive = packTree(root, tree => fs.writeFileSync(path.join(tree, 'database.db'), 'x'));
    await expect(verifyBackup(archive)).rejects.toThrow('Not a Capshaw backup: there is no manifest.json inside it');
  });

  test('a manifest of another format is refused', async () => {
    const archive = packTree(root, tree =>
      fs.writeFileSync(path.join(tree, 'manifest.json'), JSON.stringify({ format: 2 })));
    await expect(verifyBackup(archive)).rejects.toThrow('Unknown backup format 2');
  });

  test('a manifest with no database beside it is refused', async () => {
    const archive = packTree(root, tree =>
      fs.writeFileSync(path.join(tree, 'manifest.json'), JSON.stringify({ format: 1, database: { sha256: 'x' } })));
    await expect(verifyBackup(archive)).rejects.toThrow('The archive has no database.db');
  });

  test('an archive tar cannot read is refused with what tar said', async () => {
    const bad = path.join(root, 'bad.tar.gz');
    fs.writeFileSync(bad, 'not a tarball at all');
    await expect(verifyBackup(bad)).rejects.toThrow(/^tar exited with \d+: /);
  });
});

describe('restoreBackup', () => {
  async function takeBackup() {
    makeDatabase(paths.database, 5);
    fs.mkdirSync(paths.photos, { recursive: true });
    fs.writeFileSync(path.join(paths.photos, 'p.jpg'), 'photo');
    const archive = path.join(root, 'full.tar.gz');
    await createBackup({ out: archive, paths });
    return archive;
  }

  test('into an empty installation nothing is moved aside', async () => {
    const archive = await takeBackup();
    const fresh = installation(fs.mkdtempSync(path.join(root, 'fresh-')));

    const out = await restoreBackup(archive, { paths: fresh, now: new Date('2026-12-01T10:00:00Z') });
    expect(out).toMatchObject({ aside: null, movedAside: [] });
    expect(fs.readFileSync(path.join(fresh.photos, 'p.jpg'), 'utf8')).toBe('photo');
    const db = new Database(fresh.database, { readonly: true });
    expect(db.prepare('SELECT COUNT(*) AS n FROM users').get().n).toBe(5);
    db.close();
    // Nothing of the staging directory is left behind.
    expect(fs.readdirSync(fresh.dataDir).filter(n => n.startsWith('.restore-'))).toEqual([]);
  });

  test('a move across devices falls back to copy and delete', async () => {
    const archive = await takeBackup();
    const rename = jest.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('cross-device link not permitted'), { code: 'EXDEV' });
    });

    const out = await restoreBackup(archive, { paths, now: new Date('2026-12-01T10:00:00Z') });
    expect(rename).toHaveBeenCalled();
    expect(out.aside).toBe(path.join(paths.dataDir, 'pre-restore-2026-12-01T10-00-00-000Z'));
    expect(out.movedAside).toEqual(['bible_questions.db', 'photos']);
    expect(fs.readFileSync(path.join(out.aside, 'photos', 'p.jpg'), 'utf8')).toBe('photo');
    expect(fs.readFileSync(path.join(paths.photos, 'p.jpg'), 'utf8')).toBe('photo');
  });

  test('any other failure to move is thrown, not papered over', async () => {
    const archive = await takeBackup();
    jest.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    });
    await expect(restoreBackup(archive, { paths })).rejects.toThrow('permission denied');
    // The database it would have replaced is still where it was.
    expect(fs.existsSync(paths.database)).toBe(true);
  });
});

// ─── Stand-ins: tar on stdin/stdout, and a snapshot that fails its check ─────

describe('with tar and SQLite stood in for', () => {
  function fakeSpawn(code = 0, { error, stderr = '' } = {}) {
    const calls = [];
    const spawn = jest.fn((cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      const child = new EventEmitter();
      child.stderr = new EventEmitter();
      process.nextTick(() => {
        if (error) return child.emit('error', error);
        if (stderr) child.stderr.emit('data', stderr);
        child.emit('close', code);
      });
      return child;
    });
    return { spawn, calls };
  }

  function loadWith({ spawn, Database: Db } = {}) {
    let mod;
    jest.isolateModules(() => {
      if (spawn) jest.doMock('child_process', () => ({ ...jest.requireActual('child_process'), spawn }));
      if (Db) jest.doMock('better-sqlite3', () => Db);
      mod = require('../lib/backup');
    });
    jest.dontMock('child_process');
    jest.dontMock('better-sqlite3');
    return mod;
  }

  test("'-' writes the archive to stdout", async () => {
    makeDatabase(paths.database);
    const { spawn, calls } = fakeSpawn(0);
    const backup = loadWith({ spawn });
    const manifest = await backup.createBackup({ out: '-', paths });
    expect(manifest.format).toBe(1);
    expect(calls[0].args.slice(0, 2)).toEqual(['-czhf', '-']);
    expect(calls[0].opts.stdio).toEqual(['ignore', 'inherit', 'pipe']);
  });

  test("'-' reads the archive from stdin", async () => {
    const { spawn, calls } = fakeSpawn(0);
    const backup = loadWith({ spawn });
    // tar "succeeds" but unpacks nothing, so the manifest is missing.
    await expect(backup.verifyBackup('-')).rejects.toThrow('there is no manifest.json');
    expect(calls[0].args.slice(0, 2)).toEqual(['-xzf', '-']);
    expect(calls[0].opts.stdio).toEqual(['inherit', 'ignore', 'pipe']);
  });

  test('tar that cannot be started is a rejection', async () => {
    makeDatabase(paths.database);
    const backup = loadWith(fakeSpawn(0, { error: new Error('spawn tar ENOENT') }));
    await expect(backup.createBackup({ out: path.join(root, 'o.tar.gz'), paths })).rejects.toThrow('spawn tar ENOENT');
  });

  test('a snapshot that fails integrity_check is refused before anything is archived', async () => {
    makeDatabase(paths.database);
    const Real = jest.requireActual('better-sqlite3');
    function Damaged(file, opts) {
      const db = new Real(file, opts);
      db.pragma = () => 'row 3 missing from index';
      return db;
    }
    const { spawn } = fakeSpawn(0);
    const backup = loadWith({ spawn, Database: Damaged });
    await expect(backup.createBackup({ out: path.join(root, 'o.tar.gz'), paths }))
      .rejects.toThrow('The database snapshot failed integrity_check: row 3 missing from index');
    expect(spawn).not.toHaveBeenCalled();
  });

  test('an archive whose database fails integrity_check is refused on verify', async () => {
    makeDatabase(paths.database);
    const archive = path.join(root, 'good.tar.gz');
    await createBackup({ out: archive, paths });

    const Real = jest.requireActual('better-sqlite3');
    function Damaged(file, opts) {
      const db = new Real(file, opts);
      db.pragma = () => 'page 7 is never used';
      return db;
    }
    const backup = loadWith({ Database: Damaged });
    await expect(backup.verifyBackup(archive)).rejects.toThrow('database.db failed integrity_check: page 7 is never used');
  });
});
