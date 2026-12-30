// Self-check for the RA301 Ringkasan Klinikal box (synthetic data). Run: node scripts/test_ra301.js [out-folder]
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const root = __dirname + '/../assets/';
const PDFLib = require(root + 'pdf-lib.min.js');
// Same realm on purpose: pdf-lib rejects plain objects made in another vm context
Object.assign(globalThis, {
  PDFLib, window: globalThis, document: { addEventListener() {} },
  ensurePdfLibraries: async () => {}, pdfCutWarning: l => l,
  loadPdfTemplateBytes: async () => new Uint8Array(fs.readFileSync(root + 'per_ss_ra301.pdf'))
});
const read = f => fs.readFileSync(root + 'js/' + f, 'utf8');
vm.runInThisContext(read('01-core.js').match(/async function saveAsA4[\s\S]*?\n}\n/)[0]);
vm.runInThisContext(read('12-pdf-export.js').match(/function wrapText[\s\S]*?\n}\n/)[0]);
vm.runInThisContext(read('07-form-ra301.js'));

// Every string drawn in the box, with its place on the 612 x 792 form
let drawn = [];
const realDraw = PDFLib.PDFPage.prototype.drawText;
PDFLib.PDFPage.prototype.drawText = function (t, o) {
  drawn.push({ t, x: o.x, y: 792 - o.y, size: o.size, end: o.x + o.font.widthOfTextAtSize(t, o.size) });
  return realDraw.call(this, t, o);
};
async function box(name, notes) {
  drawn = [];
  const r = await generateRa301PdfBlob({
    patientName: 'Test Patient binti Contoh', patientID: '900101-12-4234', patientGender: 'Perempuan', mengandung: 'tidak',
    bahagianPemeriksaan: 'CHEST X-RAY (PA VIEW)', namaDoktor: 'DR. TEST (MMC: 12345)', tarikhMasa: '30/12/2026 10:00 AM', ringkasanKlinikal: notes
  });
  if (process.argv[2]) fs.writeFileSync(`${process.argv[2]}/ra301-${name}.pdf`, r.pdfBytes);
  assert.strictEqual((await PDFLib.PDFDocument.load(r.pdfBytes)).getPageCount(), 1, 'request page only');
  const lines = drawn.filter(d => d.x === 52 && d.y >= 444);
  for (const l of lines) {
    assert.ok(l.y <= 546, 'inside the box');
    assert.ok(l.end <= (l.y <= 481 ? 565 : 397), 'clear of the edge and the signature: ' + l.t);
  }
  return { lines, text: lines.map(l => l.t).join(' '), warnings: r.warnings.join() };
}
const words = s => s.split(/[\s|]+/).filter(Boolean).join(' ');
const prose = 'Right sided chest pain for 3 days, worse on inspiration, given 0.9% NaCl 1.5L over 2 hours and IV Tramal 50mg. ';
const short = ['Vital signs:', '  BP 120/80 mmHg', '  PR 88 bpm', '', '  SpO2 98% RA', '  Temp 37.5 C', 'Plan:', '  IV 0.9% NaCl 1.5L', '  T PCM 1g QID'];

(async () => {
  const few = await box('few-lines', short.join('\n'));
  assert.strictEqual(few.lines[0].size, 7.5);
  assert.ok(!few.text.includes('|'), 'notes that fit keep their own lines');

  const long = await box('long-text', prose.repeat(16).trim());
  assert.strictEqual(long.warnings, '');
  assert.strictEqual(words(long.text), words(prose.repeat(16)));
  assert.ok(long.lines[0].end > 500, 'uses the full width');

  const many = [...short, ...short, ...short].join('\n');
  const list = await box('short-lines', many);
  assert.strictEqual(list.warnings, '');
  assert.ok(list.text.includes('Vital signs: BP 120/80 mmHg | PR 88 bpm | SpO2 98% RA'));
  assert.strictEqual(words(list.text), words(many), 'every word and dose kept');

  assert.strictEqual((await box('too-long', prose.repeat(40))).warnings, 'Ringkasan Klinikal');
  console.log('RA301 clinical summary: ok');
})().catch(e => { console.error(e); process.exit(1); });
