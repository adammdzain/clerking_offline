// Self-check for the note page's age, adult-dose and "not in the note" logic. Run: node scripts/test_notes.js
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const read = (f) => fs.readFileSync(__dirname + '/../assets/' + f, 'utf8');
const el = {};
const mk = (id, o = {}) => (el[id] = { id, value: '', dataset: {}, ...o });
const c = { window: {}, console, setTimeout, Event: class {}, navigator: {}, document: { addEventListener() {}, getElementById: id => el[id] || null, querySelectorAll: () => [] } };
vm.createContext(c);
vm.runInContext(read('clinical_templates.js') + read('js/00-schema-overrides.js') + read('js/03-clinical-notes.js') +
  ';this.api={handleICInput,dobFromIC,patientIsChild,ADULT_DOSE,chipOutput};', c);
const { handleICInput, dobFromIC, patientIsChild, ADULT_DOSE, chipOutput } = c.api;

// An IC that can be a child's or a 100-year-old's: the child's by default, the older year when ticked
const row = { hidden: true };
['patientID', 'patientAge', 'ageYears', 'ageMonths', 'ageDays', 'ageHours', 'icBorn1900Text'].forEach(id => mk(id));
const box = mk('icBorn1900', { checked: false, closest: () => row });
const yy = (y) => String(y % 100).padStart(2, '0'), now = new Date().getFullYear();
const type = (ic) => { el.patientID.value = ic; handleICInput(); return +el.ageYears.value; };
const hundred = yy(now - 101) + '0101-12-5001';
assert.strictEqual(type(hundred), 1); assert.strictEqual(row.hidden, false, 'asked');
assert.strictEqual(el.icBorn1900Text.textContent, `Born ${now - 101}, not ${now - 1}`);
assert.strictEqual(patientIsChild(), true);
box.checked = true; handleICInput();
assert.strictEqual(+el.ageYears.value, 101); assert.strictEqual(row.hidden, false, 'can be unticked');
assert.strictEqual(dobFromIC(hundred).getFullYear(), now - 101, 'forms use the same year');
assert.strictEqual(dobFromIC(yy(now - 101) + '0102-12-5001').getFullYear(), now - 1, 'only for this IC');
assert.strictEqual(patientIsChild(), false);
type(hundred.replace(/-/g, '')); assert.strictEqual(+el.ageYears.value, 101, 'same IC without dashes');
assert.strictEqual(type(yy(now - 102) + '0101-12-5001'), 2, 'another IC starts unticked'); assert.strictEqual(box.checked, false);
assert.strictEqual(type(yy(now - 20) + '0101-12-5001'), 20); assert.strictEqual(row.hidden, true, '20 or 120: not asked');
assert.strictEqual(type('900101-12-5001'), now - 1990); assert.strictEqual(row.hidden, true);
type('A1234567'); assert.strictEqual(row.hidden, true, 'passport'); assert.strictEqual(patientIsChild(), false, 'no age: no warning');

// Adult-dose warning: under 12 only, on fields whose buttons carry a dose
el.ageYears.value = '11'; assert.strictEqual(patientIsChild(), true); el.ageYears.value = '12'; assert.strictEqual(patientIsChild(), false);
el.ageYears.value = ''; el.ageMonths.value = '3'; assert.strictEqual(patientIsChild(), true, '3 months');
for (const d of ['IV Tramal 50mg', 'IV Fentanyl 50mcg', 'T PCM 1g', 'IM ATT 0.5mg', 'Neb Salbutamol 5mg x 1', 'IV MgSO4 2G']) assert.ok(ADULT_DOSE.test(d), d);
for (const d of ['IV Drip bolus 10cc/kg', '0.9% NaCl', 'Neb Combivent x 2', 'CXR', 'KIV 2 pints']) assert.ok(!ADULT_DOSE.test(d), d);
const warned = c.window.CLINICAL_TEMPLATES.flatMap(t => t.submenus).flatMap(s => s.fields || []).filter(f => (f.chips || []).some(x => ADULT_DOSE.test(chipOutput(x)))).map(f => f.id);
assert.strictEqual(warned.join(), 'asthmaTreatment,impressionPlan');

// Copy / print / download name the cards that are not in the note
const board = read('js/16-case-board.js');
const card = (name, draft) => ({ querySelector: q => (q === '.cb-status.is-draft' ? (draft ? {} : null) : { textContent: name + ' ' }) });
const b = { toasts: [], cbRefresh() {}, showToast: (m, ms) => b.toasts.push(m + '|' + ms), cards: [], document: { querySelectorAll: () => b.cards } };
vm.createContext(b);
vm.runInContext(board.slice(board.indexOf('function cbMissingText('), board.indexOf('function cbPatientLine(')), b);
b.cards = [card('Vital Signs', true), card('Plan', false), card('Trauma', true)]; b.toastWithMissing('Copied to clipboard!');
b.cards = [card('Plan', false)]; b.toastWithMissing('Copied to clipboard!');
assert.deepStrictEqual(b.toasts, ['Copied to clipboard! Not in the note yet: Vital Signs, Trauma.|7000', 'Copied to clipboard!|2000']);
// Limb neurology: the note's lines. Sample = the user's lower limb table, plus big toe extension
const n = { document: { getElementById: () => null } };
vm.createContext(n);
vm.runInContext(read('js/24-limb-neuro.js') + ';this.api={limbNeuroNote,limbNeuroState,LIMB_NEURO};', n);
const { limbNeuroNote, limbNeuroState, LIMB_NEURO } = n.api;
const scores = (o) => Object.fromEntries(Object.entries(o).flatMap(([k, [r, l]]) => [[k + '.R', r], [k + '.L', l]].filter(x => x[1])));
const sample = { tone: ['Decreased', 'Normal'], hipFlex: ['3', '5'], hipExt: ['2', '5'], hipAdd: ['4', '5'], hipAbd: ['4', '5'], knFlex: ['4', '5'], knExt: ['2', '5'],
  anPF: ['5', '5'], anDF: ['5', '5'], toeExt: ['5', '5'], knee: ['0', '2+'], ankle: ['2+', '2+'], plantar: ['Down', 'Down'], footTap: ['Normal', 'Normal'], heelShin: ['NT', 'Normal'] };
const lower = (o, extra) => limbNeuroNote('neuroLowerLimb', limbNeuroState('neuroLowerLimb', JSON.stringify(scores(o))), extra).join('\n');
assert.strictEqual(lower(sample, { reason: 'weakness' }), `Lower limbs:
Tone: R decreased, L normal
Power R (/5): hip flex 3, ext 2, add 4, abd 4; knee flex 4, ext 2; ankle PF 5, DF 5; big toe ext 5
Power L: 5/5 in all 9 groups
Reflexes: knee R 0, L 2+; ankle R 2+, L 2+
Plantars: downgoing both sides
Foot tap: normal both sides
Heel-shin: R not tested, L normal
Reason not tested: weakness`);
assert.strictEqual(lower({}), '', 'nothing entered, nothing written');
assert.strictEqual(lower({ hipExt: ['5', ''] }), 'Lower limbs:\nPower R (/5): hip ext 5', 'one score never reads as all normal');
assert.strictEqual(lower({ sense: ['Reduced', 'Normal'] }, { R: ' below knee, 0.5cm ' }), 'Lower limbs:\nSensation: R reduced (below knee, 0.5cm), L normal');
assert.strictEqual(lower({}, { L: 'L5' }), 'Lower limbs:\nSensation: L (L5)', 'typed area is not lost');
assert.strictEqual(limbNeuroNote('neuroUpperLimb', { 'grip.R': '4', 'grip.L': 'NT' }).join('|'), 'Upper limbs:|Power R (/5): grip 4|Power L (/5): grip not tested');
for (const bad of ['', 'x{', 'null', '{"hipFlex.R":"9","zz.R":"5"}']) assert.strictEqual(Object.keys(limbNeuroState('neuroLowerLimb', bad)).length, 0, bad);
const shipped = c.window.CLINICAL_TEMPLATES.flatMap(t => t.submenus).flatMap(s => s.fields || []).filter(f => f.customInput === 'limb-neuro').map(f => f.id);
assert.strictEqual(shipped.join(), Object.keys(LIMB_NEURO).join(), 'a grid for every template field');
console.log('note page checks OK');
