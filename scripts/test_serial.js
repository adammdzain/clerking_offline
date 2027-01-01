// Self-check for Serial Chart parsing/merging (synthetic data). Run: node scripts/test_serial.js
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console, document: { addEventListener() {} }, localStorage: {}, Date, Map, Set, JSON, Math, String, Array, Object };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../assets/js/19-form-serial.js', 'utf8') + '\nthis.T={parseSerialRows,mergeSerialResults,serialValue,parseGemGases,pickSerialBaselines,serialOutOfRange,trackerLabs};', ctx);
const { parseSerialRows, mergeSerialResults, serialValue, parseGemGases, pickSerialBaselines, serialOutOfRange, trackerLabs } = ctx.T;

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
assert.strictEqual(parseSerialRows([['07:01'], ['FBC'], R('HB concentrate', '9.0')], '2026-11-25T07:00').results[0].at, '2026-11-25T07:01', 'PC clock a minute behind eHIS: still today');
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
  { at: '2026-11-25T06:10', src: 'VENOUS', pid: 'LD123456', name: 'TEST A', v: { PH: '7.35', PCO2: '44', PO2: '42', 'HCO3-(C)': '24.3', GLU: '7.1', LAC: '0.9' } },
  { at: '2026-11-25T09:30', src: 'ARTERIAL', pid: '123456', name: 'TEST A', v: { PH: '7.21', PCO2: '30', LAC: '4.2' } },
  { at: '2026-11-25T09:40', src: 'VENOUS', pid: 'LD00123457', name: 'OTHER', v: { PH: '7.40' } },      // other patient
  { at: '2026-11-25T09:45', src: 'VENOUS', pid: '1012345678', name: 'X', v: { PH: '7.40' } },        // unmatched lab number
  { at: '2026-11-25T09:50', src: 'VENOUS', pid: null, name: '', v: { PH: '7.40' } },                // blank ID
  { at: 'bad', src: 'VENOUS', pid: 'LD00123456', v: { PH: '7.0' } }                                    // malformed time
];
const g = parseGemGases(gas, 'LD00123456');
assert.strictEqual(g.count, 2);
assert.strictEqual(g.who.join(';'), 'LD123456 TEST A;123456 TEST A');
assert.strictEqual(parseGemGases(gas, '').count, 0, 'no RN: no gases');
const gAcc = [{ at: '2026-12-06T13:12', src: 'VENOUS', pid: '1026190001', name: 'A B', v: { PH: '7.30' } }];
assert.strictEqual(parseGemGases(gAcc, 'LD00000013').count, 0, 'a specimen number that is not this patient\'s: dropped');
assert.strictEqual(parseGemGases(gAcc, 'LD00000013', ['1026190001']).count, 1, 'gas keyed with this patient\'s VBG order label (seen live)');
// order label scanned into the name box, RN mistyped (seen live 30 Dec 2026)
const gName = [{ ...gAcc[0], pid: '999913', name: '1026190001 ALI' }];
const gn = parseGemGases(gName, 'LD00000013', ['1026190001']);
assert.strictEqual(gn.count, 1, 'order number in the name box');
assert.ok(gn.who[0].startsWith('999913 1026190001 ALI - not this RN'), 'the RN as typed is shown');
assert.ok(!parseGemGases([{ ...gName[0], pid: 'LD13' }], 'LD00000013', ['1026190001']).who[0].includes('not this RN'), 'right RN: no warning');
assert.strictEqual(parseGemGases(gName, 'LD00000013', ['1026190002']).count, 0, "another patient's order number: dropped");
assert.strictEqual(parseGemGases(gName, 'LD00000013').count, 0, 'mistyped RN, no order number known: dropped');
assert.strictEqual(parseGemGases(undefined, 'LD00123456').count, 0);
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
const g2 = parseGemGases([{ at: '2026-11-25T06:10', src: 'VENOUS', pid: 'LD123456', v: { PH: '7.35' } },
  { at: '2026-11-25T08:00', src: 'VENOUS', pid: 'LD123456', v: { PH: '7.30', LAC: '3.1' } }], 'LD00123456');
const c2 = [];
mergeSerialResults(c2, g2.results);
assert.strictEqual(c2.length, 2);
assert.ok(!c2[0].cells.LAC, 'LAC not split into the 06:10 column');
assert.strictEqual([c2[1].cells.BGPH, c2[1].cells.LAC].join(), '7.30,3.1');

// ---- Results tracker (phone): same chart as the work PC's answer for the same results ----
const tEv = [
  ['2026-11-24 23:40', 'FBC', [['HB concentrate', '11.0 g/dL (12~15)']]],
  ['2026-11-25 04:39', 'FBC', [['White Cell Coun', '12.06 X10^9/L (4~10) Abnormal'], ['HB concentrate', '14.5 g/dL (12~15)']]],
  ['2026-11-25 05:31', 'LFT', [['Albumin', '37 g/l (35~50)']]],
  ['2026-11-25 05:26', 'LFT', [['Globulin', '36 g/l (20~35) Abnormal']]],
  ['2026-11-25 05:43', 'Urine FEME', [['Blood', 'Trace']]],
  ['2026-11-25 06:31', 'Chemical Path', [['VBGC', 'Result Text:']]],
  ['2026-11-25 06:10', 'VBG', [['GEMweb patient', '999 1012345678 ALI'], ['pH', '7.21 (low) Abnormal'], ['HCO3', '24.3 mmol/L'], ['Lactate', '4.2 mmol/L (critical high) Abnormal'], ['Na', '140 mmol/L']]]
];
const tl = trackerLabs(tEv, '2026-11-25T07:00:12+08:00');
const tr = parseSerialRows(tl.rows), tg = parseGemGases(tl.gas, 'LD00123456', tl.gas.map(x => x.pid));
assert.strictEqual(tr.results.map(r => r.at.slice(5) + ' ' + r.key + ' ' + r.value).sort().join(';'),
  '11-24T23:40 HB 11.0;11-25T04:39 HB 14.5;11-25T04:39 TWC 12.06;11-25T05:26 ALBGLO 37/36;11-25T05:43 UERY Trace');
assert.strictEqual(tg.results.map(r => r.key + ' ' + r.value).join(';'), 'BGTIME 06:10;BGPH 7.21;HCO3 24.3;LAC 4.2', 'lab Na is not taken from the gas');
assert.strictEqual(tg.who.join(), '999 1012345678 ALI', "the gas's own ID and name are shown");
// pressed on the phone after the PC: nothing twice
const pcCols = [];
mergeSerialResults(pcCols, parseSerialRows([['23:40'], ['FBC'], R('HB concentrate', '11.0 g/dL'), ['04:39'], ['FBC'], R('White Cell Coun', '12.06 X'), R('HB concentrate', '14.5 g/dL')], '2026-11-25T05:00').results
  .concat(parseGemGases([{ at: '2026-11-25T06:10', src: 'VENOUS', pid: '123456', v: { PH: '7.21', 'HCO3-(C)': '24.3', LAC: '4.2' } }], 'LD00123456').results));
m = mergeSerialResults(pcCols, tr.results.concat(tg.results));
assert.strictEqual([m.added, m.skipped].join(), '2,7', 'only ALB/GLO and urine are new');
// PC clock 10 min behind: the tracker dated a 07:10 result as yesterday -> held back; 23 h 40 min old is kept; a gas has its own date
const late = trackerLabs([['2026-11-24 07:10', 'RP', [['K+', '6.9 mmol/l']]], ['2026-11-24 07:20', 'RP', [['K+', '4.0 mmol/l']]], ['2026-11-24 07:05', 'ABG', [['GEMweb patient', 'LD1'], ['pH', '7.4']]]], '2026-11-25T07:00:00+08:00');
assert.strictEqual(late.unsure.join(), '07:10 RP');
assert.strictEqual(parseSerialRows(late.rows).results.map(r => r.at).join(), '2026-11-24T07:20');
assert.strictEqual(late.gas.length, 1);
assert.strictEqual(trackerLabs(undefined, '').rows.length, 0);

// ---- baseline (Flow Sheet cells: [at, code, name, value, visitAt, range]) ----
assert.strictEqual(serialOutOfRange('27.00', '0 - 5'), true);
assert.strictEqual(serialOutOfRange('2.13', '2.25 - 2.55'), true);
assert.strictEqual(serialOutOfRange('<5', '0 - 5'), false);
assert.strictEqual(serialOutOfRange('4+', ' - '), false);
assert.strictEqual(serialOutOfRange('Negative', '0 - 5'), false);
const ED = '04/12/2026 15:35', IP = '04/12/2026 21:39';
const cells = [
  ['04/12/2026 17:07', 'CREATININE', 'Creatinine', '300', ED, '44 - 106'],
  ['05/12/2026 06:00', 'CREATININE', 'Creatinine', '250', IP, '44 - 106'],
  ['21/01/2026 09:56', 'CREATININE', 'Creatinine', '110', '21/01/2026 09:10', '44 - 106'],   // latest before: abnormal itself, still the baseline
  ['03/12/2024 09:38', 'CREATININE', 'Creatinine', '90', '03/12/2024 09:00', '44 - 106'],
  ['04/12/2026 17:07', 'NA', 'Sodium', '140', ED, '136 - 145'],    // first normal, later abnormal: no baseline
  ['05/12/2026 06:00', 'NA', 'Sodium', '130', IP, '136 - 145'],
  ['21/01/2026 09:56', 'NA', 'Sodium', '139', '21/01/2026 09:10', '136 - 145'],
  ['05/12/2026 06:00', 'ALT', 'Alanine Transaminase', '80', IP, '0 - 55'],   // first done on the ward: still this visit
  ['20/04/2020 16:06', 'ALT', 'Alanine Transaminase', '30', '20/04/2020 15:00', '0 - 55'],
  ['04/12/2026 17:07', 'NEUTCO', 'Neutrophil Count', '12.1', ED, '2 - 7'],
  ['04/12/2026 17:07', 'NEUTP', 'Neutrophil %', '80', ED, '40 - 80'],
  ['28/09/2026 15:14', 'NEUTCO', 'Neutrophil Count', '9.0', '28/09/2026 14:00', '2 - 7'],
  ['28/09/2026 15:14', 'NEUTP', 'Neutrophil %', '70', '28/09/2026 14:00', '40 - 80'],
  ['04/12/2026 17:07', 'ALB', 'Albumin', '30', ED, '35 - 50'],
  ['04/12/2026 17:07', 'GLO', 'Globulin', '30', ED, '20 - 35'],
  ['26/04/2020 00:12', 'ALB', 'Albumin', '40', '25/04/2020 23:39', '35 - 50'],
  ['26/04/2020 00:11', 'GLO', 'Globulin', '35', '25/04/2020 23:39', '20 - 35'],
  ['04/12/2026 17:07', 'C-REACTIVE', 'C-Reactive Protein (CRP)', '27.00', ED, '0 - 5'],   // abnormal, nothing earlier
  ['04/12/2026 17:07', 'XURIC', 'Uric Acid', '600', ED, '200 - 420'],   // matched by name
  ['21/01/2026 09:56', 'XURIC', 'Uric Acid', '400', '21/01/2026 09:10', '200 - 420'],
  ['04/12/2026 17:07', 'PH URINE', 'Ph Urine', '9', ED, '5 - 8'],      // urine: never
  ['21/01/2026 09:56', 'PH URINE', 'Ph Urine', '6', '21/01/2026 09:10', '5 - 8'],
  ['04/12/2026 17:30', 'ANA', 'ANa+', '120', ED, '136 - 145'],          // blood gas: never
  ['21/01/2026 09:56', 'ANA', 'ANa+', '139', '21/01/2026 09:10', '136 - 145']
];
const pb = pickSerialBaselines(cells, '2026-12-04T17:07');
assert.strictEqual(pb.start, '2026-12-04T15:35', 'visit = earliest ED/ward visit time');
assert.strictEqual(JSON.stringify(pb.base.CREAT), '{"v":"110","d":"21/01/26"}');
assert.ok(!pb.base.NA, 'first result normal: no baseline');
assert.strictEqual(pb.base.ALT.v + ' ' + pb.base.ALT.d, '30 20/04/20');
assert.strictEqual(pb.base.NEU.v + ' ' + pb.base.NEU.d, '9.0 (70%) 28/09/26');
assert.strictEqual(pb.base.ALBGLO.v, '40/35', 'halves 1 min apart join');
assert.strictEqual(pb.base.URIC.v, '400');
assert.ok(!pb.base.CRP && pb.abnormal.includes('CRP'), 'abnormal without an earlier result');
assert.strictEqual(Object.keys(pb.base).sort().join(), 'ALBGLO,ALT,CREAT,NEU,URIC', 'no urine / blood gas rows');
assert.strictEqual(pickSerialBaselines(cells, '2026-12-04T17:10').start, '2026-12-04T15:35', 'chart time minutes after the Flow Sheet time (seen live)');
assert.strictEqual(pickSerialBaselines(cells, '2026-12-06T12:00').start, '', 'no results this visit');
assert.strictEqual(pickSerialBaselines(cells, '').start, '');
console.log('serial chart self-check: all passed');
