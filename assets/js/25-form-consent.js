/* =======================================================
   BLOOD TRANSFUSION CONSENT (BORANG PERSETUJUAN PEMINDAHAN
   DARAH ATAU KOMPONEN DARAH, PDN 1/2005) JAVASCRIPT LOGIC
   The template is a fillable A4 PDF: each value is drawn where
   the form field of that name sits, then the fields are removed.
   Signatures and the relationship strike-outs are done by pen.
   ======================================================= */

// Typed in this form only, so they must never follow on to the next patient.
const CONSENT_TYPED_FIELDS = ['namaDoktor', 'kpDoktor', 'namaWaris', 'kpWaris', 'namaSaksi', 'kpSaksi'];

// "Lelaki / Perempuan*" as printed on the template: [left, right] of each word, and the strike height
const GENDER_WORDS = { lelaki: [394, 421.5], perempuan: [430.2, 484.5], y: 688.2 };

function openConsentModal() {
  ensurePdfLibraries();
  const modal = document.getElementById('consentModal');
  const el = id => document.getElementById('consent_' + id);

  const name = recordValue('patientName');
  const ic = recordValue('patientID');
  const rn = recordValue('patientHospitalID');
  const years = recordValue('ageYears');

  const patient = rn || ic || name;
  if (modal.dataset.patient !== patient) CONSENT_TYPED_FIELDS.forEach(id => { el(id).value = ''; });
  modal.dataset.patient = patient;

  el('patientName').value = name;
  el('patientID').value = ic;
  el('patientAge').value = recordValue('patientAge') || (years ? `${years}y` : '');
  el('patientAddress').value = recordValue('patientAddress');
  setGenderRadios('consent', resolvePatientGender(recordValue('patientGender'), ic));

  // The form already prints "Dr." before this line
  const doctor = getClinicalProfile().doctorName.replace(/^dr\b\.?\s*/i, '');
  if (doctor) el('namaDoktor').value = doctor;

  const now = new Date();
  el('tarikh').value = [now.getDate(), now.getMonth() + 1].map(n => String(n).padStart(2, '0')).concat(now.getFullYear()).join('/');

  refreshConsentPreview();
  modal.classList.add('active');
  openModalA11y(modal);
}

function closeConsentModal() {
  const modal = document.getElementById('consentModal');
  modal.classList.remove('active');
  closeModalA11y(modal);
}

document.addEventListener('DOMContentLoaded', () => {
  const modal = document.getElementById('consentModal');
  if (!modal) return;
  bindBackdropClose(modal, closeConsentModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('active') && !isTypingInField()) closeConsentModal();
  });
  modal.querySelectorAll('input').forEach(el => {
    el.addEventListener('input', debouncedConsentRefresh);
    el.addEventListener('change', debouncedConsentRefresh);
  });
});

function getConsentFormData() {
  const data = {
    patientHospitalID: recordValue('patientHospitalID'),   // file name only: the form has no RN line
    patientGender: getGenderRadios('consent', 'male', 'female')
  };
  ['tarikh', 'patientName', 'patientID', 'patientAge', 'patientAddress', ...CONSENT_TYPED_FIELDS]
    .forEach(id => { data[id] = recordValue('consent_' + id); });
  return data;
}

async function generateConsentPdfBlob(data) {
  await ensurePdfLibraries();
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const pdfDoc = await PDFDocument.load(await loadPdfTemplateBytes('./assets/per_persetujuan_darah.pdf'));
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const page = pdfDoc.getPages()[0];
  const form = pdfDoc.getForm();
  const darkNavy = rgb(0.02, 0.08, 0.4);
  const warnings = [];

  const rects = {};
  form.getFields().forEach(f => { rects[f.getName()] = f.acroField.getWidgets()[0].getRectangle(); });
  form.flatten();

  function wrap(text, maxWidth, size) {
    const lines = [];
    text.split(/\s+/).forEach(word => {
      const joined = lines.length ? lines[lines.length - 1] + ' ' + word : word;
      if (lines.length && font.widthOfTextAtSize(joined, size) <= maxWidth) lines[lines.length - 1] = joined;
      else lines.push(word);
    });
    return lines;
  }

  // One value over one or more form lines: shrink to fit first, cut (with a warning) only below 6.5pt
  function put(label, text, ...names) {
    if (!text) return;
    const boxes = names.map(n => rects[n]);
    const maxWidth = Math.min(...boxes.map(b => b.width)) - 4;
    const tooWide = (s, size) => font.widthOfTextAtSize(s, size) > maxWidth;
    let size = 10, lines, fits;
    for (;;) {
      lines = wrap(text, maxWidth, size);
      fits = lines.length <= boxes.length && !lines.some(l => tooWide(l, size));
      if (fits || size <= 6.5) break;
      size -= 0.25;
    }
    if (!fits) warnings.push(pdfCutWarning(label));
    boxes.forEach((b, i) => {
      let s = lines[i] || '';
      while (tooWide(s, size)) s = s.slice(0, -1);
      if (s) page.drawText(s, { x: b.x + 2, y: b.y + 4.5, size, font, color: darkNavy });
    });
  }

  put('Tarikh', data.tarikh, 'tarikh');
  put('Nama Pesakit', data.patientName.toUpperCase(), 'nama_pesakit');
  put('Umur', data.patientAge, 'umur');
  put('No. Kad Pengenalan', data.patientID, 'kp_pesakit');
  put('Alamat', data.patientAddress, 'alamat_1', 'alamat_2');
  put('Nama doktor', data.namaDoktor.toUpperCase(), 'nama_doktor');
  put('No. K/P doktor', data.kpDoktor, 'kp_doktor');
  put('Nama waris', data.namaWaris.toUpperCase(), 'nama_waris');
  put('No. K/P waris', data.kpWaris, 'kp_waris');
  put('Nama saksi', data.namaSaksi.toUpperCase(), 'nama_saksi');
  put('No. K/P saksi', data.kpSaksi, 'kp_saksi');

  // "Lelaki / Perempuan*": strike out the one that does not apply; unknown stays for the pen
  const strike = { male: GENDER_WORDS.perempuan, female: GENDER_WORDS.lelaki }[data.patientGender];
  if (strike) {
    page.drawLine({
      start: { x: strike[0] - 1, y: GENDER_WORDS.y }, end: { x: strike[1] + 1, y: GENDER_WORDS.y },
      thickness: 1.1, color: darkNavy
    });
  }

  const pdfBytes = await saveAsA4(pdfDoc);
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  return { blob, url: URL.createObjectURL(blob), pdfBytes, warnings };
}
