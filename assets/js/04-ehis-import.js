// Patient Demographic is filled from eHIS only (the PC helper), never from a photo.
const btnEhisPaste = document.getElementById('btnEhisPaste');
if (btnEhisPaste) btnEhisPaste.addEventListener('click', () => getFromEhis());

// The helper's desktop shortcut puts EHIS-DEMO data on the clipboard: Ctrl+V anywhere fills the patient
document.addEventListener('paste', (e) => {
  const cd = e.clipboardData || window.clipboardData;
  if (cd && applyEhisDemographics(cd.getData('text/plain'))) e.preventDefault();
});

// --- eHIS import ---
// The work PC's helper (ehis-to-eddoc.ps1) copies the open patient's eHIS Demographics
// as 'EHIS-DEMO:{json}'. Returns true if it was one.
// It runs from the desktop shortcut (then Ctrl+V here) or from getFromEhis() below.
function applyEhisDemographics(text) {
  if (!text || !text.startsWith('EHIS-DEMO:')) return false;
  let d;
  try { d = JSON.parse(text.slice(10)); } catch (err) { showToast('eHIS data could not be read: ' + err.message, 5000); return true; }
  replaceFromEhis(d);
  return true;
}

function fillEhisDemographics(d) {
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = v || '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  set('patientName', d.name);
  set('patientHospitalID', d.hospitalId);
  const g = document.getElementById('patientGender');
  if (g) { g.value = ''; delete g.dataset.fromIc; g.dispatchEvent(new Event('input', { bubbles: true })); }   // a new patient: drop the previous one's gender
  set('patientID', d.nric || d.altId);   // an IC fills age + gender itself (handleICInput)
  const old = document.getElementById('icBorn1900');
  if (old && /^\s*1\d\d\s*Y/i.test(d.age || '') && !old.closest('.ic-century').hidden) { old.checked = true; handleICInput(); }   // eHIS knows the year
  if (!calculateAgeFromIC(d.nric || d.altId)) {
    const part = u => ((d.age || '').match(new RegExp('(\\d+)\\s*' + u, 'i')) || [])[1] || '';
    ['ageYears', 'ageMonths', 'ageDays', 'ageHours'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.value = ''; delete el.dataset.fromIc; }
    });
    document.getElementById('ageYears').value = part('Y');
    document.getElementById('ageMonths').value = part('M');
    document.getElementById('ageDays').value = part('D');
    updateAge();
  }
  // eHIS's registered gender wins over the IC guess
  if (g && /^(male|female)$/i.test(d.gender || '')) {
    g.value = d.gender[0].toUpperCase() + d.gender.slice(1).toLowerCase();
    delete g.dataset.fromIc;
    g.dispatchEvent(new Event('input', { bubbles: true }));
  }
  showToast('Imported from eHIS: ' + (d.name || '') + ' (' + (d.hospitalId || '') + ')', 4000);
}

// One click: opens eddoc-ehis://get/<nonce>, a link type the work PC's helper
// registers, then watches the clipboard for the answer carrying that nonce, so an
// older copy (e.g. another patient's) is never taken. PCs without the helper: timeout.
let ehisFetchActive = false;
function getFromEhis() {
  // shortcut: "no helper" = not Windows, so a Windows PC without the helper still waits 45 s; add a helper ping if that bites
  if (!/Windows/.test(navigator.userAgent)) return ehisFromTracker();
  return ehisRequest('get', document.getElementById('btnEhisPaste'), 'Get from eHIS', replaceFromEhis);
}

// Phones (no PC helper): the account's results-tracker PC reads eHIS's Patient Details for every tracked RN
// on its 5-min check (ehis-watch.ps1, items[LD].name + .demo); Get from eHIS fills Patient Demographic from
// that, at once or when the PC's next check arrives, as long as the page is still on the same RN.
let ehisWaitLd = '', ehisWaitTimer = null, ehisWaitUntil = 0;
const ehisPageLd = () => mpLd({ fields: { values: { patientHospitalID: document.getElementById('patientHospitalID')?.value || '' } } });
function ehisWaitStop() { ehisWaitLd = ''; clearInterval(ehisWaitTimer); ehisWaitTimer = null; }

async function ehisFromTracker() {
  const ld = ehisPageLd();
  if (!ld) { showToast('Type the Hospital RN (e.g. LD12345678) first, then press Get from eHIS.', 5000); return; }
  if (!rwSignedIn()) { showToast('Sign in first (Account): on a phone, Get from eHIS reads eHIS through your results-tracker PC.', 6000); return; }
  ehisWaitStop();
  ehisWaitLd = ld;
  ehisWaitUntil = Date.now() + 12 * 60000;
  await mpPush();   // saves the tab now, so the tracker PC's next check reads this RN
  await rwRefresh();   // ends in ehisTrackerFill()
  if (ehisWaitLd !== ld) return;   // filled, or a reason was shown
  const st = rwState;
  if (!st) { ehisWaitStop(); showToast('No results-tracker PC is linked to this account (eHIS > Results tracker), so this phone cannot read eHIS.', 7000); return; }
  const last = st.at ? ` (${st.pc || 'PC'}, last check ${new Date(st.at).toTimeString().slice(0, 5)})` : '';
  showToast(`Asked the tracker PC${last}. It reads ${ld} on its next check, within 5 min; the fields fill in if this page stays on ${ld}.`, 9000);
  ehisWaitTimer = setInterval(() => { if (!document.hidden) rwRefresh(); }, 30000);
}

// After every results refresh (21-results-watch.js): fill the waiting RN once the PC has read it.
function ehisTrackerFill() {
  if (!ehisWaitLd) return;
  const ld = ehisWaitLd;
  if (ehisPageLd() !== ld) { ehisWaitStop(); return; }   // the page moved on to another patient
  const item = rwState && rwState.items && rwState.items[ld];
  if (item && item.demo && item.name) {
    ehisWaitStop();
    fillEhisDemographics({ ...item.demo, name: item.name, hospitalId: ld });
  } else if (item && !item.err && 'name' in item && !item.name) {
    ehisWaitStop();
    showToast(`The tracker PC found no patient details for ${ld} in eHIS. Check the RN.`, 7000);
  } else if (item && !item.err && !item.demo && !('name' in item)) {
    ehisWaitStop();
    showToast('The tracker PC has an old PC helper that does not read demographics. Update it (eHIS > PC helper).', 8000);
  } else if (Date.now() > ehisWaitUntil) {
    ehisWaitStop();
    showToast(`The tracker PC has not read ${ld} yet. Is it on, with eHIS logged in? Press Get from eHIS to try again.`, 8000);
  }
}

// Front-page "Fill demographics" tile = Get from eHIS.
function qaFillDemographics() {
  if (!/Windows/.test(navigator.userAgent)) {
    showToast('Fill demographics works on a work PC with the PC helper.', 4000);
    return;
  }
  return ehisRequest('get', document.getElementById('qaFill'), 'Fill demographics', replaceFromEhis);
}

// Every eHIS answer for this page (tile, Get from eHIS, Ctrl+V) goes through here: it asks before another
// patient's name goes over a page that already holds a note or findings (they would end up under the new
// name), and the patient being replaced keeps its own My patients tab and serial chart.
async function replaceFromEhis(d) {
  const val = (id) => (document.getElementById(id)?.value || '').trim();
  // a page with only a serial chart belongs to that chart's patient
  const cur = { rn: val('patientHospitalID') || (serialState && serialState.rn) || '', name: val('patientName') };
  const content = !!val('docArea') ||
    !!document.querySelector('#main-sections .main-section:not(#patient-demographic) .cb-summary.has-data');
  const other = ehisOtherPatient(cur, d);
  if (other && content &&
      !confirm(`Replace ${cur.name || 'the patient'} (${cur.rn || 'no RN'}) with ${d.name || '?'} (${d.hospitalId || 'no RN'})?\n\nThe note and cards on this page stay.`)) {
    showToast('Kept ' + (cur.name || 'the patient on this page'), 2500);
    return;
  }
  if (other && cur.rn) {
    await mpLetGo();
    if (serialState && serialStorageKey(serialState.rn) !== serialStorageKey(d.hospitalId)) serialState = null;
  }
  fillEhisDemographics(d);
}

// Is eHIS's patient a different one from the page's? The RN decides; without an RN on the page, the name.
function ehisOtherPatient(cur, d) {
  const rn = (s) => (s || '').replace(/[\s-]/g, '').toUpperCase();
  if (rn(cur.rn)) return rn(cur.rn) !== rn(d.hospitalId);
  return !!cur.name && cur.name.toUpperCase() !== (d.name || '').trim().toUpperCase();
}

// kind 'get' answers EHIS-DEMO (demographics), 'labs' EHIS-LABS (Serial Chart), 'ver' EHIS-VER (helper version),
// 'check' EHIS-CHECK (Full check: the helper answers, then opens its own window),
// 'watch' EHIS-WATCH (Results tracker setup; suffix = '/<key>' or '/off' after the nonce)
async function ehisRequest(kind, btn, idleText, onData, onTimeout, suffix = '') {
  if (ehisFetchActive) return;
  ehisFetchActive = true;
  const label = btn && btn.querySelector('span');
  if (label) label.textContent = kind === 'ver' || kind === 'check' ? 'Checking...' : kind === 'watch' ? 'Asking this PC...' : 'Getting from eHIS...';
  // Ask for clipboard access now, while the click still counts as the user's gesture:
  // Chrome only shows its one-time permission question then, not during the polling.
  try { await navigator.clipboard.readText(); } catch (err) { /* denied or unfocused: polling reports it */ }
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
  window.location.href = 'eddoc-ehis://' + kind + '/' + nonce + suffix;   // external link type: the page stays put
  const started = Date.now();
  const until = started + 45000;   // first use includes Chrome's "Open ...?" question
  let done = false, hinted = false;
  let wake = null;
  const onFocus = () => wake && wake();   // read at once when ED Doc gets focus back
  window.addEventListener('focus', onFocus);
  try {
    while (!done && Date.now() < until) {
      await new Promise(r => { wake = r; setTimeout(r, 500); });
      wake = null;
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch (err) {
        // Chrome reads the clipboard only while this page has focus
        if (!hinted && Date.now() - started > 6000 && !document.hasFocus()) {
          hinted = true;
          showToast('Almost there - click anywhere on ED Doc to finish.', 6000);
        }
        continue;
      }
      const m = /^EHIS-(DEMO|LABS|BASE|VER|CHECK|WATCH|ERR):(.*)$/s.exec(text || '');
      if (!m) continue;
      let d;
      try { d = JSON.parse(m[2]); } catch (err) { continue; }
      if (d.nonce !== nonce) continue;   // an older copy, e.g. another patient's
      done = true;
      try { await navigator.clipboard.writeText(''); } catch (err) { /* the helper clears it after 60 s anyway */ }
      if (m[1] === 'ERR') showToast('eHIS: ' + d.error, 6000);
      else if (m[1] === ({ get: 'DEMO', labs: 'LABS', base: 'BASE', ver: 'VER', check: 'CHECK', watch: 'WATCH' })[kind]) {
        await onData(d);
        // After onData: its own toast ("Imported from eHIS..." / "N results added") would otherwise
        // replace the warning at once. VER: the PC helper page reports the version itself.
        if (m[1] !== 'VER' && m[1] !== 'WATCH') checkHelperVersionFromAnswer(d);
      }
    }
    if (!done && onTimeout) onTimeout();
    else if (!done) showToast('No answer from eHIS. Is the PC helper installed on this PC (eHIS > PC helper) and a patient chart open?', 7000);
  } finally {
    window.removeEventListener('focus', onFocus);
    if (label) label.textContent = idleText;
    ehisFetchActive = false;
  }
}
