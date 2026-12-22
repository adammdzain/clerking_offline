// self-check: ED Doc flags an outdated PC helper once, from Get from eHIS / labs answers
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const toasts = [];
const ctx = { document: { addEventListener() {}, getElementById: () => null }, showToast: (m) => toasts.push(m), window: { location: {} } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../assets/js/20-pc-helper.js', 'utf8') + ';this.V=EHIS_HELPER_VERSION;this.chk=checkHelperVersionFromAnswer;', ctx);
ctx.chk({ helper: ctx.V });            assert.strictEqual(toasts.length, 0, 'current version: no toast');
ctx.chk({});                           assert.strictEqual(toasts.length, 1, 'no helper field (pre-2026.11.27.1): toast');
assert.ok(toasts[0].includes('out of date'));
ctx.chk({ helper: '2026.11.25.2' });   assert.strictEqual(toasts.length, 1, 'only once per page load');
// a helper NEWER than the page (stale cached tab) is not "out of date"
vm.runInContext('pcHelperOutdatedShown = false', ctx);
ctx.chk({ helper: '2026.12.31.1' });    assert.strictEqual(toasts.length, 1, 'newer helper: no toast');
ctx.chk({ helper: '2027.1.1.1' });     assert.strictEqual(toasts.length, 1, 'newer year: no toast');
ctx.chk({ helper: '2026.11.27.0' });   assert.strictEqual(toasts.length, 2, 'older counter: toast');
// the warning keeps an import message that is already showing
vm.runInContext('pcHelperOutdatedShown = false', ctx);
ctx.document.getElementById = (id) => id === 'toast' ? { textContent: 'Imported from eHIS: A (B).', classList: { contains: () => true } } : null;
ctx.chk({});
assert.ok(toasts[2].startsWith('Imported from eHIS: A (B). The PC helper'), 'import message kept: ' + toasts[2]);
// Order bloods passes the eHIS patient ID only when it looks like one
ctx.document.getElementById = () => ({ value: ' ld00000011 ' }); vm.runInContext('orderBloods()', ctx);
assert.strictEqual(ctx.window.location.href, 'eddoc-ehis://order/LD00000011');
ctx.document.getElementById = () => ({ value: 'RN 12/26' }); vm.runInContext('orderBloods()', ctx);
assert.strictEqual(ctx.window.location.href, 'eddoc-ehis://order');
ctx.document.getElementById = () => ({ value: ' ld00000012 ' }); vm.runInContext('orderTto()', ctx);
assert.strictEqual(ctx.window.location.href, 'eddoc-ehis://tto/LD00000012');
ctx.document.getElementById = () => ({ value: '' }); vm.runInContext('orderTto()', ctx);
assert.strictEqual(ctx.window.location.href, 'eddoc-ehis://tto');
// Plan numbering: "1. " is stripped, a leading decimal dose is not (0.9% must not become 9%)
const notes = fs.readFileSync(__dirname + '/../assets/js/03-clinical-notes.js', 'utf8');
const lt = notes.slice(notes.indexOf('function lineTokens('), notes.indexOf('function toggleSingleChip('));
vm.runInContext(lt + ';this.lt=lineTokens;', ctx);
assert.deepStrictEqual(Array.from(ctx.lt('0.9% NaCl 1 pint\n1.5L IV NS\n0.5mg IM adrenaline\n2. NBM\n3) IV PCM 1g\n4.\n10. CBD')),
  ['0.9% NaCl 1 pint', '1.5L IV NS', '0.5mg IM adrenaline', 'NBM', 'IV PCM 1g', 'CBD']);
assert.deepStrictEqual(Array.from(ctx.lt('1. 0.9% NaCl')), ['0.9% NaCl']);
// Front-page "Fill demographics": is eHIS's patient a different one from the page's?
const ehis = fs.readFileSync(__dirname + '/../assets/js/04-ehis-import.js', 'utf8');
vm.runInContext(ehis.slice(ehis.indexOf('function ehisOtherPatient('), ehis.indexOf('\n// kind \'get\' answers')) + ';this.other=ehisOtherPatient;', ctx);
assert.strictEqual(ctx.other({ rn: 'LD 123-4', name: 'A' }, { hospitalId: 'ld1234', name: 'B' }), false, 'same RN, spacing/case ignored');
assert.strictEqual(ctx.other({ rn: 'LD123', name: 'A' }, { hospitalId: 'LD999', name: 'A' }), true, 'different RN');
assert.strictEqual(ctx.other({ rn: '', name: 'AHMAD' }, { hospitalId: 'LD1', name: 'ahmad' }), false, 'no RN on page: same name');
assert.strictEqual(ctx.other({ rn: '', name: 'AHMAD' }, { hospitalId: 'LD1', name: 'SITI' }), true, 'no RN on page: other name');
assert.strictEqual(ctx.other({ rn: '', name: '' }, { hospitalId: 'LD1', name: 'SITI' }), false, 'empty page: nothing to replace');
// Get from eHIS (tile, card button, Ctrl+V): another patient over a page with a note is asked first
(async () => {
  const el = { docArea: { value: 'Hx: chest pain' }, patientHospitalID: { value: 'LD00000003' }, patientName: { value: 'ALI' } };
  const did = [];
  const c = { did, answer: false, asked: 0, window: { location: {} }, confirm: () => { c.asked++; return c.answer; }, showToast() {},
    document: { addEventListener() {}, getElementById: id => el[id] || null, querySelector: () => null },
    mpLetGo: async () => { did.push('let go'); }, serialStorageKey: rn => rn };
  vm.createContext(c);
  vm.runInContext('var serialState = { rn: "LD00000003" };' + ehis + ';fillEhisDemographics = (d) => did.push(d.name); this.paste = applyEhisDemographics;', c);
  const paste = async (d) => { did.length = 0; assert.strictEqual(c.paste('EHIS-DEMO:' + JSON.stringify(d)), true); await new Promise(r => setImmediate(r)); return did.join(); };
  const siti = { name: 'SITI', hospitalId: 'LD00000099' };
  assert.strictEqual(await paste(siti), '', 'No: nothing filled'); assert.strictEqual(c.asked, 1); assert.ok(c.serialState);
  c.answer = true;
  assert.strictEqual(await paste(siti), 'let go,SITI', "Yes: the old patient's tab is kept first"); assert.strictEqual(c.serialState, null, 'and its serial chart does not follow');
  c.asked = 0;
  assert.strictEqual(await paste({ name: 'ALI BIN ABU', hospitalId: 'LD 00000003' }), 'ALI BIN ABU', 'same RN: filled at once'); assert.strictEqual(c.asked, 0);
  // Full check: the link the helper gets, and what this page says when it answers or stays silent
  let clip = '', state = '';
  const f = { window: { location: {}, addEventListener() {}, removeEventListener() {} }, crypto: require('crypto').webcrypto, Date, setTimeout: (fn) => setImmediate(fn), showToast() {},
    navigator: { userAgent: 'Windows', clipboard: { readText: async () => clip, writeText: async (t) => { clip = t; } } },
    document: { addEventListener() {}, hasFocus: () => true, getElementById: (id) => id === 'pcHelperStatus' ? { style: {}, set textContent(v) { state = v; } } : null } };
  vm.createContext(f);
  vm.runInContext(ehis + fs.readFileSync(__dirname + '/../assets/js/20-pc-helper.js', 'utf8') + ';this.full=fullCheckPc;this.V=EHIS_HELPER_VERSION;', f);
  const run = f.full(); await new Promise(r => setImmediate(r));
  const link = /^eddoc-ehis:\/\/check\/([0-9a-f]{16})$/.exec(f.window.location.href);
  assert.ok(link, 'full check link: ' + f.window.location.href);
  clip = 'EHIS-CHECK:' + JSON.stringify({ nonce: link[1], helper: f.V });
  await run;
  assert.ok(state.startsWith('This PC answered'), state); assert.strictEqual(clip, '', 'answer taken off the clipboard: the helper waits for this');
  let now = 0; f.Date = { now: () => (now += 5000) };   // an old helper never answers
  await f.full(); assert.ok(state.startsWith('This PC did not answer'), state);
  assert.ok(fs.readFileSync(__dirname + '/../assets/js/00-events.js', 'utf8').includes("'fullCheckPc'"), 'button handler allowed');
  console.log('pc-helper checks OK');
})().catch(err => { console.error(err); process.exit(1); });
