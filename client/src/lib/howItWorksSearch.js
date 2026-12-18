// ─── Searching How It Works ─────────────────────────────────────────────────
//
// The search bar at the top of How It Works looks through every word a
// section shows: its title, the menu it sits under, its paragraphs, lists,
// steps, notes, table cells, and the boxes of its flowcharts. Every word typed
// has to be found somewhere in the section for it to match, in any order, so
// "song leader reminder" finds the section that mentions all three.

// Keys that hold names for the code rather than words for the reader.
const NOT_WORDS = new Set(['id', 'kind', 'tone', 'start', 'from', 'to', 'workflow', 'audience', 'menu', 'page']);

function collect(value, out) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach(v => collect(v, out));
  else if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) if (!NOT_WORDS.has(key)) collect(v, out);
  }
  return out;
}

const fold = text => String(text || '').toLowerCase().replace(/\*\*/g, '').replace(/→/g, ' ');

// Everything a section says, as one lower-case string to look through.
export function sectionText(section, menuLabel = '') {
  return fold([section.title, menuLabel, ...collect(section.blocks, [])].join(' \n '));
}

// The words typed, lower-cased, with nothing empty and nothing twice.
export function searchTerms(query) {
  return [...new Set(fold(query).split(/\s+/).filter(Boolean))];
}

export function matches(text, terms) {
  return terms.every(t => text.includes(t));
}

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Splits text into the pieces to draw, marking those that match a term, so
// the page can highlight what was searched for. Longer terms are tried first,
// so "songs" is marked whole rather than as "song" and an "s".
export function markTerms(text, terms) {
  const str = String(text ?? '');
  if (!terms.length || !str) return [{ text: str, hit: false }];
  const pattern = new RegExp(`(${[...terms].sort((a, b) => b.length - a.length).map(escape).join('|')})`, 'gi');
  return str.split(pattern).filter(Boolean).map(piece => ({ text: piece, hit: terms.includes(piece.toLowerCase()) }));
}
