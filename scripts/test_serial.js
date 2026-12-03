// Self-check for Serial Chart parsing/merging (synthetic data). Run: node scripts/test_serial.js
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console, document: { addEventListener() {} }, localStorage: {}, Date, Map, Set, JSON, Math, String, Array, Object };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../assets/js/19-form-serial.js', 'utf8') + '\nthis.T={parseSerialRows,mergeSerialResults,serialValue,parseGemGases};', ctx);
const { parseSerialRows, mergeSerialResults, serialValue, parseGemGases } = ctx.T;

assert.strictEqual(serialValue('12.06 X10^9/L (4~10) Abnormal'), '12.06');
assert.strictEqual(serialValue('> 90 (~)'), '>90');
assert.strictEqual(serialValue('Light Yellow'), 'Light Yellow');
assert.strictEqual(serialValue('0.92 Number (1~1.5) Abnormal'), '0.92');

const R = (l, v) => ['&nbsp', l, v];   // first cell as the real helper sends it
const rows = [
  ['06:31'], ['Laboratory'], ['Chemical Path'], R('VBGC', 'Result Text:'),
  ['05:43'], ['Laboratory'], ['Chemical Path'], ['Urine FEME'], R('Ph Urine', '6.5 (5~8)'), R('TP', 'Negative'),
  R('Blood', 'Trace'), R('GLUC_URINE', 'Negative'), R('Color', 'Light Yellow'),
  ['05:26'], ['Chemical Path'], ['LFT'], R('Total Protein', '92 g/l (64~83) Abnormal'), R('Albumin', '48 g/l (35~50)'), R('Globulin', '44 g/l (20~35) Abnormal'),
  ['05:26'], ['RP'], R('Na+', '137 mmol/l (136~145)'), R('Creat', '62 umol/l (44~106)'), R('Creatine Kinase', '123 U/L (1~145)'), R('CRP', '7 mg/l Abnormal'),
  ['23:40'], ['Laboratory'], ['Haematology'], ['FBC'], R('HB concentrate', '11.0 g/dL (12~15)'),   // yesterday
  ['04:39'], ['Laboratory'], ['Haematology'], ['FBC'], R('White Cell Coun', '12.06 X10^9/L (4~10) Abnormal'),
  R('HB concentrate', '14.5 g/dL (12~15)'), R('Neutrophil %', '64.2 % (40~80)'), R('Neutrophil Coun', '7.7 X10^9/L (2~7) Abnormal'),
  R('Lymphocyte %', '28 % (1~3)'), R('MCHC', '32.3 g/dL'), R('HbA1c', '6.1 %'),
  ['More..(dtl)']
];
const { results, others } = parseSerialRows(rows, '2026-11-25T07:00');
const get = (k, at) => results.find(r => r.key === k && (!at || r.at === at));
assert.strictEqual(get('NEU').value, '7.7 (64.2%)');
assert.strictEqual(get('LYMP').value, '28%');
assert.strictEqual(get('ALBGLO').value, '48/44');
assert.strictEqual(get('UPROT').value, 'Negative');
assert.strictEqual(get('UERY').value, 'Trace');
assert.strictEqual(get('UPH').value, '6.5');
assert.strictEqual(get('CK').value, '123');
assert.strictEqual(get('CREAT').value, '62');
assert.strictEqual(get('HBA1C').value, '6.1');
assert.strictEqual(get('HB', '2026-11-24T23:40').value, '11.0', 'time after now = yesterday');
assert.strictEqual(get('HB', '2026-11-25T04:39').value, '14.5');
assert.ok(!results.some(r => r.key === 'TP'), 'LFT Total Protein is not urine TP');
assert.strictEqual(others.map(o => o.label).sort().join(), 'Color,MCHC,Total Protein');

const cols = [];
let m = mergeSerialResults(cols, results);
assert.strictEqual(m.added, results.length);
assert.strictEqual(cols.length, 2, 'repeat HB opens a second column');
assert.strictEqual(cols[0].at, '2026-11-24T23:40');
assert.strictEqual(cols[0].cells.HB, '11.0');
assert.strictEqual(cols[0].cells.TWC, '12.06', 'everything else joins the first 24 h column');
assert.strictEqual(cols[1].cells.HB, '14.5');
assert.strictEqual(cols[1].time, '04:39');
assert.strictEqual(Object.keys(cols[1].cells).length, 1);

m = mergeSerialResults(cols, results);   // same click again
assert.strictEqual([m.added, m.skipped, cols.length].join(), [0, results.length, 2].join());

// next day: new results more than 24 h after the first column start a new column
const next = parseSerialRows([['08:00'], ['FBC'], R('HB concentrate', '13.9 g/dL')], '2026-11-26T09:00').results;
mergeSerialResults(cols, next);
assert.strictEqual(cols.length, 3);
assert.strictEqual(cols[2].date, '26/11/2026');

// ALB and GLO listed under different times are still one result, in one column
const split = parseSerialRows([['05:31'], ['LFT'], R('Albumin', '37 g/l (35~50)'), R('ALT', '23 U/L'),
  ['05:26'], ['LFT'], R('Globulin', '36 g/l (20~35) Abnormal'), R('Total Bilirubin', '12 umol/l'),
  ['01:00'], ['LFT'], R('Albumin', '30 g/l')], '2026-12-02T07:00').results;   // 01:00: >2 h away, stays alone
const alb = split.filter(r => r.key === 'ALBGLO').map(r => r.at + ' ' + r.value).sort();
assert.strictEqual(alb.join(';'), '2026-12-02T01:00 30/;2026-12-02T05:26 37/36');
const scols = [];
mergeSerialResults(scols, split);
assert.strictEqual(scols.filter(c => c.cells.ALBGLO === '37/36').length, 1);
assert.ok(!scols.some(c => c.cells.ALBGLO === '/36' || c.cells.ALBGLO === '37/'));
// a chart saved by the old build ("/36" at 05:26 with TB, "37/" at 05:31 alone) heals on the next import
const old = [
  { at: '2026-12-02T05:26', date: '02/12/2026', time: '05:26', cells: { ALBGLO: '/36', TB: '12' }, src: { ALBGLO: '2026-12-02T05:26', TB: '2026-12-02T05:26' } },
  { at: '2026-12-02T05:31', date: '02/12/2026', time: '05:31', cells: { ALBGLO: '37/' }, src: { ALBGLO: '2026-12-02T05:31' } }
];
mergeSerialResults(old, split);
assert.strictEqual(old.filter(c => c.cells.ALBGLO).map(c => c.time + ' ' + c.cells.ALBGLO).join(';'), '01:00 30/;05:26 37/36');
assert.ok(!old.some(c => c.time === '05:31' && !Object.keys(c.cells).length), 'emptied stray column removed');
// a typed value (no src) is never touched by the repair
const typed = [{ at: '2026-12-02T05:00', date: '02/12/2026', time: '05:00', cells: { ALBGLO: '40/30' }, src: {} }];
mergeSerialResults(typed, split);
assert.strictEqual(typed.find(c => c.time === '05:00').cells.ALBGLO, '40/30');

// GEMweb blood gases: ID match on digits, venous/arterial, one gas stays in one column
const gas = [
  { at: '2026-11-25T06:10', src: 'VENOUS', pid: 'LD361234', name: 'TEST A', v: { PH: '7.35', PCO2: '44', PO2: '42', 'HCO3-(C)': '24.3', GLU: '7.1', LAC: '0.9' } },
  { at: '2026-11-25T09:30', src: 'ARTERIAL', pid: '361234', name: 'TEST A', v: { PH: '7.21', PCO2: '30', LAC: '4.2' } },
  { at: '2026-11-25T09:40', src: 'VENOUS', pid: 'LD00361235', name: 'OTHER', v: { PH: '7.40' } },      // other patient
  { at: '2026-11-25T09:45', src: 'VENOUS', pid: '1012345678', name: 'X', v: { PH: '7.40' } },        // unmatched lab number
  { at: '2026-11-25T09:50', src: 'VENOUS', pid: null, name: '', v: { PH: '7.40' } },                // blank ID
  { at: 'bad', src: 'VENOUS', pid: 'LD00361234', v: { PH: '7.0' } }                                    // malformed time
];
const g = parseGemGases(gas, 'LD00361234');
assert.strictEqual(g.count, 2);
assert.strictEqual(g.who.join(';'), 'LD361234 TEST A;361234 TEST A');
assert.strictEqual(parseGemGases(gas, '').count, 0, 'no RN: no gases');
assert.strictEqual(parseGemGases(undefined, 'LD00361234').count, 0);
const gcols = [{ at: '2026-11-25T04:39', date: '25/11/2026', time: '04:39', cells: { HB: '14.5' }, src: { HB: '2026-11-25T04:39' } }];
m = mergeSerialResults(gcols, g.results);
assert.strictEqual(m.added, 7 + 4);
assert.strictEqual(gcols.length, 2, 'second gas repeats pH: opens its own column');
assert.strictEqual([gcols[0].cells.BGTIME, gcols[0].cells.BGPH, gcols[0].cells.HCO3, gcols[0].cells.BGGLU, gcols[0].cells.LAC].join(), '06:10,7.35,24.3,7.1,0.9');
assert.strictEqual([gcols[1].cells.BGTIME, gcols[1].cells.BGPH, gcols[1].cells.LAC].join(), '09:30 ABG,7.21,4.2');
assert.strictEqual(gcols[0].cells.LAC, '0.9', 'the ABG lactate stays with its own gas, not in the gap of the first');
m = mergeSerialResults(gcols, g.results);
assert.strictEqual([m.added, m.skipped].join(), '0,11', 're-import skipped');
// grouping: a later gas with a test the first lacked still goes whole into its own column
const g2 = parseGemGases([{ at: '2026-11-25T06:10', src: 'VENOUS', pid: 'LD361234', v: { PH: '7.35' } },
  { at: '2026-11-25T08:00', src: 'VENOUS', pid: 'LD361234', v: { PH: '7.30', LAC: '3.1' } }], 'LD00361234');
const c2 = [];
mergeSerialResults(c2, g2.results);
assert.strictEqual(c2.length, 2);
assert.ok(!c2[0].cells.LAC, 'LAC not split into the 06:10 column');
assert.strictEqual([c2[1].cells.BGPH, c2[1].cells.LAC].join(), '7.30,3.1');
console.log('serial chart self-check: all passed');
