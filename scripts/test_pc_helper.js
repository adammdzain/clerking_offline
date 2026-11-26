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
// Order bloods passes the eHIS patient ID only when it looks like one
ctx.document.getElementById = () => ({ value: ' ld00368324 ' }); vm.runInContext('orderBloods()', ctx);
assert.strictEqual(ctx.window.location.href, 'eddoc-ehis://order/LD00368324');
ctx.document.getElementById = () => ({ value: 'RN 12/26' }); vm.runInContext('orderBloods()', ctx);
assert.strictEqual(ctx.window.location.href, 'eddoc-ehis://order');
console.log('pc-helper checks OK');
