/* =======================================================
   PC HELPER: install page (download the password-protected installer zip, check the
   helper on this PC) and the eHIS menu's Open eHIS and Order bloods. The helper itself is pc-helper/ in
   the repo; scripts/build_dist.py zips it into downloads/eddoc-pc-helper.zip.
   ======================================================= */
const EHIS_HELPER_VERSION = '2026.12.23.1';   // keep equal to $HelperVersion in pc-helper/ehis-to-eddoc.ps1 (build checks)

function openPcHelperModal() {
  document.getElementById('pcHelperStatus').textContent = '';
  const modal = document.getElementById('pcHelperModal');
  modal.classList.add('active');
  openModalA11y(modal);
}

function closePcHelperModal() {
  const modal = document.getElementById('pcHelperModal');
  modal.classList.remove('active');
  closeModalA11y(modal);
}

function setPcHelperStatus(text, ok) {
  const el = document.getElementById('pcHelperStatus');
  el.textContent = text;
  el.style.color = ok ? 'var(--accent)' : '';
}

function checkPcHelper() {
  setPcHelperStatus('Checking this PC...', false);
  return ehisRequest('ver', document.getElementById('btnPcHelperCheck'), 'Check this PC', (d) => {
    if (d.version === EHIS_HELPER_VERSION) setPcHelperStatus(`Installed and up to date (version ${d.version}).`, true);
    else setPcHelperStatus(`Installed, but version ${d.version || '?'} is not the current ${EHIS_HELPER_VERSION}. Download the installer above, extract it and double-click Setup, then Update.`, false);
  }, () => setPcHelperStatus(`Not installed, or older than version ${EHIS_HELPER_VERSION} (older ones cannot answer). Download the installer above, extract it and double-click Setup.`, false));
}

// Full check: the helper answers here first (which proves the link and the clipboard), then opens its own window
// with the tests and the result. Its results never come to this page.
function fullCheckPc() {
  setPcHelperStatus('Asking this PC...', false);
  return ehisRequest('check', document.getElementById('btnPcFullCheck'), 'Full check',
    () => setPcHelperStatus('This PC answered. The Full check window is opening: press Start there.', true),
    () => setPcHelperStatus(`This PC did not answer. The PC helper is not installed, is older than version ${EHIS_HELPER_VERSION}, or Chrome was not allowed to open it or read the clipboard. Install or update it with the steps above, then try again.`, false));
}

// eHIS menu (header). Nothing comes back to the page for either: the PC helper runs the
// eHIS auto-login, or opens the order picker on top of everything.
function openEhis() {
  window.location.href = 'eddoc-ehis://login';
  showToast('Opening eHIS... (only on PCs with the PC helper)', 4000);
}

// Opens the helper's Setup window (ehis-setup.ps1) from the installed folder: saved login,
// order sets, repair, uninstall.
function openPcHelperSetup() {
  window.location.href = 'eddoc-ehis://setup';
  showToast('Opening Setup on this PC... (needs the PC helper, version 2026.11.25.2 or newer)', 5000);
}

// Sends the patient's eHIS ID when ED Doc has one, so the picker's background option
// (order + Record Collection + Dispatch, hidden) needs no typing.
function orderBloods() {
  const id = (document.getElementById('patientHospitalID')?.value || '').trim().toUpperCase();
  window.location.href = /^[A-Z]{2}\d{6,10}$/.test(id) ? 'eddoc-ehis://order/' + id : 'eddoc-ehis://order';
  showToast('Opening the order picker on this PC... (needs the PC helper)', 5000);
}

// TTO (home medicines): the helper's drug-set picker releases them to pharmacy in a hidden eHIS chart.
// Same ID rule as Order bloods; an open eHIS chart still wins on the PC.
function orderTto() {
  const id = (document.getElementById('patientHospitalID')?.value || '').trim().toUpperCase();
  window.location.href = /^[A-Z]{2}\d{6,10}$/.test(id) ? 'eddoc-ehis://tto/' + id : 'eddoc-ehis://tto';
  showToast('Opening the TTO picker on this PC... (needs PC helper 2026.12.16.1)', 5000);
}

// Every Get from eHIS / Get labs answer carries the helper's version (none before 2026.11.27.1).
// Versions are dates plus a counter ("2026.11.27.1"): compare part by part as numbers.
// Negative when a is older than b; a missing version counts as older than any.
function compareHelperVersions(a, b) {
  if (!a) return b ? -1 : 0;
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

// Warns only when the helper is OLDER than this page expects; a newer helper (a cached ED Doc
// tab older than the helper) is fine. Keeps the import message that is already showing.
let pcHelperOutdatedShown = false;
function checkHelperVersionFromAnswer(d) {
  if (pcHelperOutdatedShown || compareHelperVersions(d.helper, EHIS_HELPER_VERSION) >= 0) return;
  pcHelperOutdatedShown = true;
  const toast = document.getElementById('toast');
  const shown = toast && toast.classList.contains('show') ? toast.textContent.trim() + ' ' : '';
  showToast(`${shown}The PC helper on this PC is out of date (${d.helper || 'older version'}; current ${EHIS_HELPER_VERSION}). Update it: eHIS > PC helper.`, 9000);
}

document.addEventListener('DOMContentLoaded', () => {
  const modal = document.getElementById('pcHelperModal');
  if (!modal) return;
  bindBackdropClose(modal, closePcHelperModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('active') && !isTypingInField()) closePcHelperModal();
  });
});
