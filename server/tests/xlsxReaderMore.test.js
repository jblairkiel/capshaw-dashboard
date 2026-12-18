// The .xlsx reader against hand-written workbook parts: every cell type, cells
// and rows without positions, entities, theme/indexed/gradient fills, tints in
// each hue, and workbooks that are missing parts or too large.
const JSZip = require('jszip');
const { readWorkbook, serialToIso, columnIndex, columnName, applyTint } = require('../lib/xlsxReader');

const WORKBOOK = (sheets, extra = '') => `<?xml version="1.0"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<workbookPr ${extra}/><sheets>${sheets}</sheets></workbook>`;
const RELS = rels => `<?xml version="1.0"?><Relationships>${rels}</Relationships>`;
const SHEET = rows => `<?xml version="1.0"?><worksheet><sheetData>${rows}</sheetData></worksheet>`;

async function zipOf(parts) {
  const zip = new JSZip();
  for (const [name, text] of Object.entries(parts)) zip.file(name, text);
  return zip.generateAsync({ type: 'nodebuffer' });
}

// One sheet called "S" at xl/worksheets/sheet1.xml, with whatever else is given.
const oneSheet = (rows, parts = {}) => zipOf({
  'xl/workbook.xml': WORKBOOK('<sheet name="S" sheetId="1" r:id="rId1"/>'),
  'xl/_rels/workbook.xml.rels': RELS('<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>'),
  'xl/worksheets/sheet1.xml': SHEET(rows),
  ...parts,
});

afterEach(() => jest.restoreAllMocks());

describe('cells', () => {
  test('every cell type: shared, inline, formula string, error, boolean, number, empty', async () => {
    const book = await readWorkbook(await oneSheet(`
      <row r="1">
        <c r="A1" t="s"><v>0</v></c>
        <c r="B1" t="s"><v>9</v></c>
        <c r="C1" t="inlineStr"><is><r><t>Inline </t></r><r><t>rich</t></r></is></c>
        <c r="D1" t="inlineStr"></c>
        <c r="E1" t="str"><f>A1</f><v>A &amp; B</v></c>
        <c r="F1" t="str"><f>X</f></c>
        <c r="G1" t="e"><v>#N/A</v></c>
        <c r="H1" t="b"><v>1</v></c>
        <c r="I1" t="b"><v>0</v></c>
        <c r="J1"><v>42.5</v></c>
        <c r="K1"><v></v></c>
      </row>`, {
      'xl/sharedStrings.xml': '<sst><si><t>caf&#233; &#x2014; &nbsp; &lt;b&gt;</t></si></sst>',
    }));
    const row = book.sheets[0].rows[0];
    expect(row.map(c => c?.value)).toEqual([
      'café — &nbsp; <b>', '', 'Inline rich', '', 'A & B', undefined, '#N/A', true, false, 42.5, undefined,
    ]);
    expect(book.date1904).toBe(false);
  });

  test('cells and rows with no reference follow on from the one before', async () => {
    const book = await readWorkbook(await oneSheet(`
      <row r="2"><c r="C2"><v>1</v></c><c><v>2</v></c><c><v>3</v></c></row>
      <row><c><v>9</v></c></row>`));
    const { rows } = book.sheets[0];
    expect(rows[0]).toBeUndefined();
    expect(rows[1].map(c => c?.value)).toEqual([undefined, undefined, 1, 2, 3]);
    expect(rows).toHaveLength(2);   // the row with no number is dropped
  });

  test('the 1904 date system is reported', async () => {
    const buf = await zipOf({
      'xl/workbook.xml': WORKBOOK('<sheet name="S" sheetId="1" r:id="rId1"/>', 'date1904="1"'),
      'xl/_rels/workbook.xml.rels': RELS('<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>'),
      'xl/worksheets/sheet1.xml': SHEET(''),
    });
    expect((await readWorkbook(buf)).date1904).toBe(true);
  });
});

describe('fills', () => {
  const STYLES = `<styleSheet>
    <fills count="9">
      <fill><patternFill patternType="none"/></fill>
      <fill><patternFill patternType="gray125"/></fill>
      <fill><patternFill patternType="solid"><fgColor theme="4" tint="0.5"/></patternFill></fill>
      <fill><patternFill patternType="solid"><fgColor indexed="64"/><bgColor rgb="FF123456"/></patternFill></fill>
      <fill><patternFill><fgColor rgb="FFFF0000"/></patternFill></fill>
      <fill><gradientFill><stop position="0"><color rgb="FF00FF00"/></stop><stop position="1"><color rgb="FF0000FF"/></stop></gradientFill></fill>
      <fill><gradientFill></gradientFill></fill>
      <fill><patternFill patternType="solid"><fgColor theme="99"/></patternFill></fill>
      <fill><patternFill patternType="solid"><fgColor rgb="nothex"/></patternFill></fill>
    </fills>
    <cellXfs>
      <xf fillId="0"/><xf fillId="2"/><xf fillId="3"/><xf fillId="4"/><xf fillId="5"/><xf fillId="6"/><xf fillId="7"/><xf fillId="8"/><xf/><xf fillId="1"/>
    </cellXfs>
  </styleSheet>`;
  const THEME = `<a:theme xmlns:a="x"><a:themeElements><a:clrScheme name="T">
    <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window"/></a:lt1>
    <a:accent1><a:srgbClr val="4472c4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`;

  test('theme with tint, a background behind an automatic foreground, a pattern with no type, gradients, and nothing', async () => {
    const cells = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((s, i) => `<c r="${columnName(i)}1" s="${s}"/>`).join('');
    const book = await readWorkbook(await oneSheet(`<row r="1">${cells}</row>`, { 'xl/styles.xml': STYLES, 'xl/theme/theme1.xml': THEME }));
    const colours = Array.from({ length: 9 }, (_, i) => book.sheets[0].rows[0]?.[i]?.colour ?? null);
    expect(colours).toEqual([
      `#${applyTint('4472C4', 0.5)}`,   // theme 4 = accent1, lightened
      '#123456',                        // fg "automatic", so the bg
      null,                             // no patternType reads as none
      '#00FF00',                        // a gradient's first stop
      null,                             // a gradient with no stops
      null,                             // a theme colour the theme does not have
      null,                             // not a colour
      null,                             // an xf with no fillId is fill 0
      null,                             // gray125
    ]);
  });

  test('a workbook\'s own indexed palette replaces Excel\'s', async () => {
    const styles = `<styleSheet><colors><indexedColors><rgbColor rgb="FFABCDEF"/></indexedColors></colors>
      <fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor indexed="0"/></patternFill></fill></fills>
      <cellXfs><xf fillId="0"/><xf fillId="1"/></cellXfs></styleSheet>`;
    const book = await readWorkbook(await oneSheet('<row r="1"><c r="A1" s="1"/></row>', { 'xl/styles.xml': styles }));
    expect(book.sheets[0].rows[0][0]).toEqual({ value: null, colour: '#ABCDEF' });
  });

  test('Excel\'s legacy palette is used otherwise', async () => {
    const styles = `<styleSheet><fills><fill/><fill><patternFill patternType="solid"><fgColor indexed="10"/></patternFill></fill></fills>
      <cellXfs><xf/><xf fillId="1"/></cellXfs></styleSheet>`;
    const book = await readWorkbook(await oneSheet('<row r="1"><c r="A1" s="1"><v>1</v></c></row>', { 'xl/styles.xml': styles }));
    expect(book.sheets[0].rows[0][0]).toEqual({ value: 1, colour: '#FF0000' });
  });
});

describe('applyTint', () => {
  test('no tint is the colour itself', () => {
    expect(applyTint('4472C4', 0)).toBe('4472C4');
  });

  test('a grey stays grey, lightened or darkened', () => {
    expect(applyTint('808080', 0.5)).toBe('C0C0C0');
    expect(applyTint('808080', -0.5)).toBe('404040');
  });

  test('each hue survives a small tint (red, green and blue the largest; light and dark colours)', () => {
    for (const hex of ['C04040', '40C040', '4040C0', 'FFCCCC', '330011', '00FFFF', 'FF00FF']) {
      const lighter = applyTint(hex, 0.0001);
      expect(lighter).toMatch(/^[0-9A-F]{6}$/);
      // A tiny tint changes almost nothing.
      for (let i = 0; i < 6; i += 2) {
        expect(Math.abs(parseInt(lighter.slice(i, i + 2), 16) - parseInt(hex.slice(i, i + 2), 16))).toBeLessThanOrEqual(1);
      }
    }
  });

  test('full tints are white and black', () => {
    expect(applyTint('4472C4', 1)).toBe('FFFFFF');
    expect(applyTint('4472C4', -1)).toBe('000000');
  });
});

describe('the workbook', () => {
  test('something that is not a zip, or a zip with no workbook, says so', async () => {
    expect((await readWorkbook(Buffer.from('nope'))).error).toMatch(/not an Excel workbook/);
    expect((await readWorkbook(await zipOf({ 'other.txt': 'x' }))).error).toMatch(/older \.xls file/);
  });

  test('a workbook that unpacks to more than 60 MB is refused before it is read', async () => {
    jest.spyOn(JSZip, 'loadAsync').mockResolvedValue({ files: { a: { _data: { uncompressedSize: 61 * 1024 * 1024 } }, b: {} }, file: () => null });
    expect((await readWorkbook(Buffer.from('x'))).error).toBe('That workbook is too large to read.');
  });

  test('sheets with no relationship, or whose part is missing, are skipped; absolute and ./ targets are followed', async () => {
    const buf = await zipOf({
      'xl/workbook.xml': WORKBOOK(`
        <sheet name="Orphan" sheetId="1" r:id="rId9"/>
        <sheet name="Gone" sheetId="2" r:id="rId2"/>
        <sheet name="Absolute" sheetId="3" r:id="rId3" state="veryHidden"/>
        <sheet name="Dotted" sheetId="4" r:id="rId4"/>`),
      'xl/_rels/workbook.xml.rels': RELS(`
        <Relationship Id="rId2" Target="worksheets/missing.xml"/>
        <Relationship Id="rId3" Target="/xl/worksheets/a.xml"/>
        <Relationship Id="rId4" Target="./worksheets/b.xml"/>`),
      'xl/worksheets/a.xml': SHEET('<row r="1"><c r="A1"><v>1</v></c></row>'),
      'xl/worksheets/b.xml': SHEET('<row r="1"><c r="A1"><v>2</v></c></row>'),
    });
    const book = await readWorkbook(buf);
    expect(book.sheets.map(s => [s.name, s.hidden, s.rows[0][0].value])).toEqual([['Absolute', true, 1], ['Dotted', false, 2]]);
  });

  test('a workbook whose sheets are all missing, or with no relationships part, has no sheets', async () => {
    const buf = await zipOf({ 'xl/workbook.xml': WORKBOOK('<sheet name="S" sheetId="1" r:id="rId1"/>') });
    expect((await readWorkbook(buf)).error).toBe('There are no sheets in that workbook.');
  });
});

describe('helpers', () => {
  test('serialToIso refuses what is not a positive number, and counts from 1904 when told', () => {
    expect(serialToIso('45907')).toBeNull();
    expect(serialToIso(0)).toBeNull();
    expect(serialToIso(Infinity)).toBeNull();
    expect(serialToIso(1, true)).toBe('1904-01-02');
    expect(serialToIso(45907.75)).toBe('2025-09-07');
  });

  test('column letters both ways, and a reference with no letters is column A', () => {
    expect(columnIndex('AA10')).toBe(26);
    expect(columnIndex('12')).toBe(0);
    expect(columnName(0)).toBe('A');
    expect(columnName(701)).toBe('ZZ');
  });
});
