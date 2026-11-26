/* =======================================================
   PC HELPER: install page (download the password-protected installer zip, check the
   helper on this PC) and the eHIS menu's Open eHIS and Order bloods. The helper itself is pc-helper/ in
   the repo; scripts/build_dist.py zips it into downloads/eddoc-pc-helper.zip.
   ======================================================= */
const EHIS_HELPER_VERSION = '2026.11.27.1';   // keep equal to $HelperVersion in pc-helper/ehis-to-eddoc.ps1 (build checks)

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

// Every Get from eHIS / Get labs answer carries the helper's version (none before 2026.11.27.1).
let pcHelperOutdatedShown = false;
function checkHelperVersionFromAnswer(d) {
  if (pcHelperOutdatedShown || d.helper === EHIS_HELPER_VERSION) return;
  pcHelperOutdatedShown = true;
  showToast(`The PC helper on this PC is out of date (${d.helper || 'older version'}; current ${EHIS_HELPER_VERSION}). Update it: eHIS > PC helper.`, 9000);
}

document.addEventListener('DOMContentLoaded', () => {
  const modal = document.getElementById('pcHelperModal');
  if (!modal) return;
  bindBackdropClose(modal, closePcHelperModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('active') && !isTypingInField()) closePcHelperModal();
  });
});
