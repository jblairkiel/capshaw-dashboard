#!/usr/bin/env node
// ─── Work & School reference lists ────────────────────────────────────────────
//
// Downloads the public lists behind the occupation and major pickers, keeps
// only what the portal uses, and writes them to
// server/assets/reference/work-reference.json.gz, which is committed.
//
//   - O*NET occupations, job titles and related occupations, from the O*NET
//     database (U.S. Department of Labor, Employment and Training
//     Administration), licensed CC BY 4.0. The portal credits it on How It
//     Works. "Job Titles" was called "Alternate Titles" before release 30.3;
//     either name is accepted.
//   - College programs (majors) from the Classification of Instructional
//     Programs 2020, published by the National Center for Education Statistics.
//
// Run by .github/workflows/work-reference.yml, which commits the result. To
// update to a newer O*NET release, run that workflow again (or this script on
// a computer with internet access): it finds the newest release itself.
//
//   node tools/reference/build-work-reference.js [--onet 31.0] [--out path]

const fs   = require('fs');
const path = require('path');
const zlib = require('zlib');

const ONET_SITE = 'https://www.onetcenter.org';
const CIP_URLS  = [
  'https://nces.ed.gov/ipeds/cipcode/Files/CIPCode2020.csv',
  'https://nces.ed.gov/ipeds/cipCode/Files/CIPCode2020.csv',
];
const DEFAULT_OUT = path.join(__dirname, '..', '..', 'server', 'assets', 'reference', 'work-reference.json.gz');

// How many related occupations to keep for each one. O*NET ranks them; the
// first ten are its "primary" matches.
const RELATED_PER_OCCUPATION = 10;

// ─── CSV ─────────────────────────────────────────────────────────────────────

// RFC 4180: quoted fields may hold commas, doubled quotes and line breaks.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else { quoted = false; }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) { row.push(field); if (row.some(v => v !== '')) rows.push(row); }
  return rows;
}

// Rows as objects keyed by header, with the headers trimmed and any byte-order
// mark dropped.
function records(text) {
  const [header, ...rows] = parseCsv(text.replace(/^﻿/, ''));
  const keys = header.map(h => h.trim());
  return rows.map(r => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

// NCES writes codes as ="01.0101" so spreadsheets keep the leading zero.
function cipValue(value) {
  return String(value ?? '').replace(/^="?/, '').replace(/"$/, '').trim();
}

function pick(record, ...names) {
  for (const name of names) if (record[name] !== undefined) return record[name];
  return undefined;
}

// ─── Downloads ───────────────────────────────────────────────────────────────

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'capshaw-dashboard reference build' } });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.text();
}

async function latestOnetRelease() {
  const html = await get(`${ONET_SITE}/database.html`);
  const found = [...html.matchAll(/db_(\d+)_(\d+)_(?:csv|text|excel)/g)].map(m => [Number(m[1]), Number(m[2])]);
  if (!found.length) throw new Error('Could not find an O*NET release on the database page');
  found.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  return `${found[0][0]}.${found[0][1]}`;
}

async function onetFile(release, ...names) {
  const folder = `${ONET_SITE}/dl_files/database/db_${release.replace('.', '_')}_csv`;
  let lastError;
  for (const name of names) {
    try { return records(await get(`${folder}/${name}.csv`)); } catch (err) { lastError = err; }
  }
  throw lastError;
}

async function cipFile() {
  let lastError;
  for (const url of CIP_URLS) {
    try { return records(await get(url)); } catch (err) { lastError = err; }
  }
  throw lastError;
}

// ─── Trim ────────────────────────────────────────────────────────────────────

const ONET_CODE = /^\d{2}-\d{4}\.\d{2}$/;

function buildOccupations(rows) {
  const out = [];
  for (const r of rows) {
    const code  = pick(r, 'O*NET-SOC Code');
    const title = pick(r, 'Title');
    if (!ONET_CODE.test(code || '') || !title) continue;
    out.push([code, title, pick(r, 'Description') || '']);
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

function buildTitles(rows, known) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const code  = pick(r, 'O*NET-SOC Code');
    const title = pick(r, 'Job Title', 'Alternate Title');
    const short = pick(r, 'Short Title') || '';
    if (!known.has(code) || !title) continue;
    const key = `${code}|${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(short && short !== 'n/a' ? [title, code, short] : [title, code]);
  }
  return out;
}

function buildRelated(rows, known) {
  const byCode = new Map();
  for (const r of rows) {
    const code    = pick(r, 'O*NET-SOC Code');
    const related = pick(r, 'Related O*NET-SOC Code');
    const index   = Number(pick(r, 'Index')) || 999;
    if (!known.has(code) || !known.has(related) || code === related) continue;
    if (!byCode.has(code)) byCode.set(code, []);
    byCode.get(code).push([index, related]);
  }
  const out = {};
  for (const [code, list] of byCode) {
    out[code] = list.sort((a, b) => a[0] - b[0]).slice(0, RELATED_PER_OCCUPATION).map(x => x[1]);
  }
  return out;
}

const tidyTitle = t => t.replace(/\s+/g, ' ').replace(/\.$/, '').trim();

// NCES writes the family names in capitals ("HEALTH PROFESSIONS AND RELATED
// PROGRAMS"); the pickers show them as ordinary titles.
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
function titleCase(text) {
  if (text !== text.toUpperCase()) return text;
  return text.toLowerCase().replace(/[a-z][a-z'-]*/g, (word, offset) => {
    const before = text[offset - 1];
    const startsPart = offset === 0 || before === '/' || before === '(' || before === '-';
    return !startsPart && SMALL_WORDS.has(word) ? word : word[0].toUpperCase() + word.slice(1);
  });
}

function buildPrograms(rows) {
  const families = [];
  const programs = [];
  for (const r of rows) {
    const code  = cipValue(pick(r, 'CIPCode'));
    const title = tidyTitle(cipValue(pick(r, 'CIPTitle')));
    const action = cipValue(pick(r, 'Action')).toLowerCase();
    if (!title || action === 'deleted' || action.startsWith('moved') || /^reserved$/i.test(title)) continue;
    if (/^\d{2}$/.test(code)) families.push([code, titleCase(title)]);
    else if (/^\d{2}\.\d{4}$/.test(code)) programs.push([code, title]);
  }
  return {
    families: families.sort((a, b) => a[0].localeCompare(b[0])),
    programs: programs.sort((a, b) => a[0].localeCompare(b[0])),
  };
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const out = opt('--out') || DEFAULT_OUT;

  const release = opt('--onet') || await latestOnetRelease();
  console.log(`O*NET release ${release}`);

  const occupationRows = await onetFile(release, 'occupation_data');
  const titleRows      = await onetFile(release, 'job_titles', 'alternate_titles');
  const relatedRows    = await onetFile(release, 'related_occupations');
  const cipRows        = await cipFile();

  const occupations = buildOccupations(occupationRows);
  const known       = new Set(occupations.map(o => o[0]));
  const titles      = buildTitles(titleRows, known);
  const related     = buildRelated(relatedRows, known);
  const { families, programs } = buildPrograms(cipRows);

  const counts = {
    occupations: occupations.length,
    titles: titles.length,
    related: Object.keys(related).length,
    families: families.length,
    programs: programs.length,
  };
  console.log(JSON.stringify(counts));
  // A broken download is far likelier than a list that shrank this much.
  if (counts.occupations < 800 || counts.titles < 20000 || counts.programs < 1000 || counts.families < 30) {
    throw new Error('A list came back much smaller than expected; nothing was written');
  }

  const data = {
    version: 1,
    sources: {
      onet:  { release, license: 'CC BY 4.0', publisher: 'U.S. Department of Labor, Employment and Training Administration' },
      cip:   { edition: '2020', publisher: 'National Center for Education Statistics' },
    },
    occupations,
    titles,
    related,
    studyFamilies: families,
    studyPrograms: programs,
  };

  fs.mkdirSync(path.dirname(out), { recursive: true });
  // Node writes no timestamp into the gzip header, so the same data always
  // gives the same bytes and a rerun with no change leaves nothing to commit.
  const json = JSON.stringify(data);
  fs.writeFileSync(out, zlib.gzipSync(Buffer.from(json), { level: 9 }));
  console.log(`Wrote ${out} (${json.length} bytes before compression)`);
}

if (require.main === module) {
  main().catch(err => { console.error(err.message); process.exit(1); });
}

module.exports = { titleCase, parseCsv, records, cipValue, buildOccupations, buildTitles, buildRelated, buildPrograms };
