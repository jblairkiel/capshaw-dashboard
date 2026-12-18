// Adds a plain approved member with a local password to a phone-shots run's
// throwaway database, so the screenshots show what an ordinary member sees.
// Run by phone-shots/run.js with CAPSHAW_DATA_DIR pointing at the run's work
// directory, never at real data.
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '../../..');
const work = process.argv[2];
if (!work || !process.env.CAPSHAW_DATA_DIR || !process.env.CAPSHAW_DATA_DIR.startsWith(work)) {
  console.error('member.js is run by phone-shots/run.js, against a work directory only.');
  process.exit(1);
}
const db = require(`${REPO}/server/db`);
const { hashPassword } = require(`${REPO}/server/lib/passwords`);

// Local only, like the guide login: it exists in the throwaway database alone.
const MEMBER = { email: 'member@example.com', password: 'Member-Sample-Password-2026' };

(async () => {
  const facts = JSON.parse(fs.readFileSync(path.join(work, 'facts.json'), 'utf8'));
  const taken = new Set(db.prepare('SELECT directory_id FROM users WHERE directory_id IS NOT NULL').all().map(r => r.directory_id));
  const person = db.prepare(`SELECT * FROM directory WHERE name LIKE ? ORDER BY id`).all(`% ${facts.family}`).find(p => !taken.has(p.id))
    || db.prepare('SELECT * FROM directory ORDER BY id').all().find(p => !taken.has(p.id));
  db.prepare(`
    INSERT INTO users (provider, provider_id, email, name, role, password_hash, email_verified_at, directory_id)
    VALUES ('local', ?, ?, ?, 'approved', ?, datetime('now'), ?)
  `).run(MEMBER.email, MEMBER.email, person.name, await hashPassword(MEMBER.password), person.id);
  facts.member = { ...MEMBER, name: person.name };
  fs.writeFileSync(path.join(work, 'facts.json'), JSON.stringify(facts, null, 2));
  console.log(`  member login for ${person.name}`);
})().catch(e => { console.error(e); process.exit(1); });
