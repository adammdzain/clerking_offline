// TTO dose calculator on the phone (assets/js/26-phone-orders.js): the sums, and when a dose may change by itself.
// node scripts/test_dose_calc.js   (the dose table is in the gitignored pc-helper/)
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const root = path.join(__dirname, '..'), read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const rowsOf = (t) => t.split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#')).map(l => l.split(';').map(x => x.trim()));
const table = rowsOf(read('pc-helper/ehis-tto-mgkg.txt'));
assert(table.length === 10 && table.every(r => r.length === 8));
const els = {}, el = (id) => els[id] || (els[id] = { value: '', innerHTML: '', textContent: '', hidden: false, querySelectorAll: () => [] });
const c = vm.createContext({ document: { getElementById: el, activeElement: null }, rwEsc: (s) => String(s), console, table });
vm.runInContext(read('assets/js/26-phone-orders.js'), c);
const run = (code) => vm.runInContext(code, c);

for (const [drug, pick, kg, age, dose, other, capped] of rowsOf(read('scripts/dose_cases.txt'))) {
  const f = c.dcFor(drug, table), why = `${drug} ${pick} ${kg} kg ${age}`;
  if (dose === 'none') { assert.strictEqual(f, null, why); continue; }
  if (dose === 'AGE') { assert.strictEqual(f.age, true, why); continue; }
  const row = f.rows.length > 1 ? f.rows.find(r => r[1] === pick) : f.rows[0];
  if (dose === 'PICK') { assert(f.rows.length > 1 && !row, why); continue; }
  const r = c.dcDose(c.dcKg(kg), row ? +row[2] : +pick, f.per, row ? c.dcMax(row[4], c.dcMonths(age)) : 0, row ? row[6] : 'MG');
  assert.strictEqual([r.dose, r.other, r.capped].join('|'), [dose, other, capped === 'capped'].join('|'), why);
}
// the dose sent is the exact one, or the maximum; the mL is that dose to the nearest 0.1 (0.01 under 1 mL); in mL never over the maximum
for (const r of table.filter(r => r[2] !== 'AGE')) for (let kg = 1; kg <= 120; kg += 0.1) for (const per of r[5] ? [+r[5]] : [0.5, 1, 24, 25, 40, 50]) {
  const k = +kg.toFixed(1), max = c.dcMax(r[4], 200), why = `${r[0]} ${k} ${per}`, exact = Math.min(k * r[2], max);
  const d = c.dcDose(k, +r[2], per, max, 'MG'), ml = parseFloat(d.other.replace('about ', ''));
  assert(Math.abs(parseFloat(d.dose) - exact) < 0.0051 && Math.abs(ml - exact / per) <= (exact / per < 1 ? 0.0051 : 0.051), `${why}: ${d.dose} ${d.other}`);
  assert(parseFloat(c.dcDose(k, +r[2], per, max, 'ML').dose) * per <= max + 1e-6, why + ' in mL');
}
for (const [t, n] of [['11.3', 11.3], [' 4 ', 4], ['0.9', 0], ['201', 0], ['3200', 0], ['11,3', 0], ['', 0], ['1e1', 0], ['-4', 0], ['11.', 0]]) assert.strictEqual(c.dcKg(t), n, t);
for (const [a, n] of [['3Y7M', 43], ['9M', 9], ['22D', 0], ['55H', 0], ['40Y', 480], ['', null], ['?', null]]) assert.strictEqual(c.dcMonths(a), n, a);
assert(c.dcOdd(120, c.dcMonths('2Y')) && c.dcOdd(1.2, c.dcMonths('2Y')) && !c.dcOdd(12, c.dcMonths('2Y')) && !c.dcOdd(3, 0) && !c.dcOdd(100, c.dcMonths('40Y')) && !c.dcOdd(20, null));

// when a dose may change
const A = 'AMOXICILLIN TRIHYDRATE 125MG/5ML SYRUP (60ML)', P = 'Paracetamol 120mg/5mL Syrup (120mL)', T = 'Paracetamol 500mg Tab', S = 'Ampicillin + Sulbactam 250mg/5ml Susp';
run(`poKind = 'tto'; poPt = { age: '3Y5M' }; poList = { tto: { mgkg: table } };`);
const add = (...l) => { c.L = l; run(`poKg = ''; poDrugs = []; L.forEach(([drug, dose, freq]) => poAddDrug({ set: 's', drug, dose, freq, days: '5', nm: false })); poDrugs.forEach((d, i) => poCalcShow(i));`); };
const d = (i) => run(`poDrugs[${i}]`), is = (i, dose, freq, why) => assert.strictEqual(d(i).dose + '/' + d(i).freq, dose + '/' + freq, why);
add([P, '150 MG', 'TID'], [A, '500 MG', 'TID'], [T, '1000 MG', 'QID'], [S, '375 MG', 'BD']);
is(0, '150 MG', 'TID', 'no weight: as the set'); is(1, '500 MG', 'TID');
c.poWeight('14');
is(0, '210 MG', 'QID', 'fills by itself'); assert(d(0).note.includes('15 mg/kg x 14 kg = 210 MG (about 8.8 mL). Set dose was 150 MG'), d(0).note); assert.strictEqual(els.poDose0.value, '210 MG');
is(1, '', 'TID', 'two choices: the fixed dose does not stay'); assert(/Standard or High/.test(d(1).warn));
is(2, '1000 MG', 'QID', 'tablet untouched'); is(3, '375 MG', 'BD', 'not in the table: untouched'); assert(/Not calculated/.test(d(3).warn));
c.poDosePick(1, 'High'); is(1, '630 MG', 'BD'); c.poDosePick(1, 'Standard'); is(1, '210 MG', 'TDS');
c.poDrugEdit(1, 'freq', 'TID'); assert.strictEqual(d(1).warn, '', 'TID is TDS'); c.poDrugEdit(1, 'freq', 'BD'); assert(/for TDS, not BD/.test(d(1).warn)); is(1, '210 MG', 'BD');
c.poWeight('15'); is(1, '225 MG', 'BD', 'a frequency the doctor chose stays, with the warning');
c.poMgkg(3, '25'); is(3, '375 MG', 'BD'); assert(/no maximum/.test(d(3).note)); c.poMgkg(3, ''); is(3, '', 'BD', 'mg/kg taken away');
c.poDrugEdit(0, 'dose', '190 MG'); c.poWeight('20'); is(0, '190 MG', 'QID', 'typed by hand: never overwritten'); assert.strictEqual(d(0).how, '', 'and not shown as calculated');
c.poMgkg(0, '10'); is(0, '200 MG', 'QID', 'until the doctor changes the mg/kg');
c.poWeight(''); is(0, '', 'QID', 'weight cleared: blank, not the set dose'); is(1, '', 'BD'); is(2, '1000 MG', 'QID');
add([P, '150 MG', 'QID']); c.poWeight('15'); is(0, '225 MG', 'QID', 'the exact dose'); c.poWeight('70'); assert(d(0).note.includes('= 1050 MG, CAPPED at the maximum: 1000 MG (about 41.7 mL)'), d(0).note); c.poWeight('2'); c.poWeight('20'); is(0, '300 MG', 'QID'); c.poWeight('200.5'); is(0, '', 'QID', 'impossible weight');
console.log('dose calculator: ok');
