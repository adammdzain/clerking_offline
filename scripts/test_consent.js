// Self-check for the blood transfusion consent PDF (synthetic data). Run: node scripts/test_consent.js
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const root = __dirname + '/../assets/';
const PDFLib = require(root + 'pdf-lib.min.js');
// Same realm on purpose: pdf-lib rejects plain objects made in another vm context
Object.assign(globalThis, {
  PDFLib, document: { addEventListener() {} },
  ensurePdfLibraries: async () => {}, pdfCutWarning: l => l, saveAsA4: d => d.save(),
  loadPdfTemplateBytes: async () => new Uint8Array(fs.readFileSync(root + 'per_persetujuan_darah.pdf'))
});
vm.runInThisContext(fs.readFileSync(root + 'js/25-form-consent.js', 'utf8'));

const data = {
  tarikh: '23/12/2026', patientName: 'Nur Aisyah Humaira binti Muhammad Khairul Anwar', patientID: '900101-12-4234',
  patientAge: '36y 11m 22d', patientGender: 'female',
  patientAddress: 'No 12, Lorong Seri Perdana 3, Taman Seri Perdana Fasa 2, Jalan Segama, 91100 Lahad Datu, Sabah',
  namaDoktor: 'Test Doctor', kpDoktor: '', namaWaris: 'Muhammad Khairul Anwar bin Abdullah', kpWaris: '', namaSaksi: '', kpSaksi: ''
};
(async () => {
  const ok = await generateConsentPdfBlob(data);
  assert.strictEqual(ok.warnings.length, 0, ok.warnings.join());
  const out = await PDFLib.PDFDocument.load(ok.pdfBytes);
  assert.strictEqual(out.getPageCount(), 1);
  assert.strictEqual(out.getForm().getFields().length, 0);   // nothing left to edit after filling
  if (process.argv[2]) fs.writeFileSync(process.argv[2], ok.pdfBytes);

  const long = await generateConsentPdfBlob({ ...data, patientAddress: data.patientAddress.repeat(4), kpWaris: 'X'.repeat(90) });
  assert.strictEqual(long.warnings.join(), 'Alamat,No. K/P waris');
  console.log('consent form: ok');
})().catch(e => { console.error(e); process.exit(1); });
