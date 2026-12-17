import { describe, test, expect } from 'vitest';
import { sectionText, searchTerms, matches, markTerms } from '../lib/howItWorksSearch';

// What the How It Works search looks through, and how it marks what it found.

describe('sectionText', () => {
  const section = {
    id: 'upcoming-service', title: 'Upcoming Service', audience: 'everyone', menu: 'worship', page: 'upcoming',
    blocks: [
      { p: 'The **song leader** submits it.' },
      { list: ['A list item'] }, { steps: ['A step'] }, { note: 'A note' },
      { table: { head: ['Tab'], rows: [['Song Requests']] } },
      { chart: { title: 'A chart', start: 'a', nodes: [{ id: 'a', kind: 'step', label: 'A box' }], edges: [{ from: 'a', to: 'a' }] } },
      { workflow: 'visitor-follow-up', intro: 'An intro' },
    ],
  };
  const text = sectionText(section, 'Worship');

  test('holds every word the reader sees, lower-cased, without the bold marks', () => {
    for (const word of ['upcoming service', 'worship', 'song leader', 'a list item', 'a step', 'a note', 'tab', 'song requests', 'a chart', 'a box', 'an intro']) {
      expect(text).toContain(word);
    }
    expect(text).not.toContain('**');
  });

  test('leaves out the names meant for the code', () => {
    for (const word of ['upcoming-service', 'visitor-follow-up', 'everyone', 'outcome']) expect(text).not.toContain(word);
  });
});

test('searchTerms splits on spaces, lower-cases, and drops repeats and empties', () => {
  expect(searchTerms('  Song  LEADER song ')).toEqual(['song', 'leader']);
  expect(searchTerms('Worship → Upcoming')).toEqual(['worship', 'upcoming']);
  expect(searchTerms('')).toEqual([]);
});

test('matches needs every term, in any order', () => {
  expect(matches('the song leader is reminded', ['leader', 'song'])).toBe(true);
  expect(matches('the song leader is reminded', ['leader', 'potluck'])).toBe(false);
  expect(matches('anything', [])).toBe(true);
});

describe('markTerms', () => {
  test('marks each term, whatever its case', () => {
    expect(markTerms('Songs and a song', ['song'])).toEqual([
      { text: 'Song', hit: true }, { text: 's and a ', hit: false }, { text: 'song', hit: true },
    ]);
  });

  test('prefers the longer term', () => {
    expect(markTerms('songs', ['song', 'songs'])).toEqual([{ text: 'songs', hit: true }]);
  });

  test('takes terms with special characters literally', () => {
    expect(markTerms('Is it (a) test?', ['(a)', 'test?'])).toEqual([
      { text: 'Is it ', hit: false }, { text: '(a)', hit: true }, { text: ' ', hit: false }, { text: 'test?', hit: true },
    ]);
  });

  test('with nothing to mark, gives the text back whole', () => {
    expect(markTerms('Plain', [])).toEqual([{ text: 'Plain', hit: false }]);
    expect(markTerms(undefined, ['x'])).toEqual([{ text: '', hit: false }]);
  });
});
