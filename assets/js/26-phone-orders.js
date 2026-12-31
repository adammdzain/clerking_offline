/* =======================================================
   PHONE ORDERS: bloods and TTO (home medicines) from the doctor's own phone. The phone asks (functions/api/orders),
   the linked work PC (pc-helper/ehis-watch.ps1 -Phone) reads eHIS's ED list and places the order.
   Every order is confirmed with the phone's fingerprint / screen lock (a passkey), runs once, and is
   dropped when no PC takes it within 2 minutes. Nothing about it is kept on the phone.
   ======================================================= */
const PO_POLL_MS = 2000;
let poState = null, poList = null, poListId = '', poPt = null, poSets = new Set(), poTests = new Set(), poPrep = null, poRun = 0, poFindText = '';
let poKind = 'bloods', poDrugs = [];   // poDrugs: { set ('' = added by hand), drug, dose, freq, days, nm (not by mouth) }

const poB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const poEl = (id) => document.getElementById(id);
const poArgs = (...a) => rwEsc(JSON.stringify(a));

async function poApi(path, body) {
  const res = await fetch('./api/orders/' + path, {
    method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin',
    headers: body ? { 'x-eddoc': '1', 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'ED Doc did not answer (' + res.status + ')');
  return d;
}

function poSay(text, bad) {
  const el = poEl('poStatus');
  el.textContent = text || '';
  el.style.color = bad ? 'var(--danger, #dc2626)' : '';
  if (bad) el.scrollIntoView({ block: 'nearest' });   // the buttons are at the bottom of a long list
}
function poShow(step) {
  for (const s of ['Setup', 'List', 'Tests', 'Tto', 'Confirm', 'Result']) poEl('po' + s).hidden = s !== step;
}

async function openPhoneOrders() {
  const modal = poEl('phoneOrdersModal');
  modal.classList.add('active');
  openModalA11y(modal);
  poShow(''); poSay('Loading...');
  try { poState = await poApi('status'); }
  catch (err) { poSay(err.message === 'signed out' ? 'Sign in to ED Doc first (Account), with "This is my own device" ticked.' : err.message, true); return; }
  // an order that is still running, or whose answer has not been read, comes first
  const j = poState.job;
  if (j && (j.status === 'queued' || j.status === 'taken' || (sessionStorage.getItem('po_read') !== j.id && j.status !== 'done'))) return poFollow(j.id);
  poStart();
}
function closePhoneOrders() {
  poRun++;   // stops the polling
  poList = poPt = poPrep = null; poListId = ''; poKind = 'bloods'; poSets.clear(); poTests.clear(); poDrugs = [];
  poEl('poTtoWho').textContent = ''; poEl('poRows').innerHTML = ''; poEl('poWho').textContent = ''; poEl('poOrder').innerHTML = ''; poEl('poAnswer').textContent = '';
  const modal = poEl('phoneOrdersModal');
  modal.classList.remove('active');
  closeModalA11y(modal);
}

function poStart() {
  poPt = poPrep = null; poSets.clear(); poTests.clear(); poDrugs = []; poFindText = '';
  poEl('poKindBloods').checked = poKind === 'bloods'; poEl('poKindTto').checked = poKind === 'tto'; poEl('poFind').value = '';
  if (!poState.key) {
    poShow('Setup'); poSay('');
    poEl('poFresh').hidden = poState.fresh; poEl('poKeyBtn').disabled = !poState.fresh;
    return;
  }
  poLoad();
}

async function poKey() {
  if (!window.PublicKeyCredential) { poSay('This browser cannot use a fingerprint here. Open ED Doc in Chrome.', true); return; }
  try {
    const k = await poApi('key', {});
    const c = await navigator.credentials.create({ publicKey: {
      challenge: rwUnB64(k.challenge), rp: { name: 'ED Doc' }, user: { id: new TextEncoder().encode(k.user), name: k.name, displayName: k.name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], timeout: 60000,
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    } });
    await poApi('key-save', { id: k.id, credentialId: poB64(c.rawId), publicKey: poB64(c.response.getPublicKey()),
      clientDataJSON: poB64(c.response.clientDataJSON), authenticatorData: poB64(c.response.getAuthenticatorData()) });
    poState.key = true; showToast('Fingerprint set up for orders.', 4000); poStart();
  } catch (err) { poSay(err.name === 'NotAllowedError' ? 'Cancelled. Nothing was set up.' : err.message, true); }
}

// polls a job until it is answered; stops when the window is closed or something newer is asked
async function poWait(id, limitMs, tick) {
  const run = ++poRun, t0 = Date.now();
  for (;;) {
    let j = null;
    try { j = await poApi('job?id=' + encodeURIComponent(id)); } catch (err) { if (/10 minutes/.test(err.message)) throw err; }   // no signal for a moment: ask again
    if (run !== poRun) return null;
    if (j && j.status !== 'queued' && j.status !== 'taken') return j;
    if (Date.now() - t0 > limitMs) return j || { status: 'nosignal' };
    if (tick) tick(j);
    await new Promise(r => setTimeout(r, PO_POLL_MS));
    if (run !== poRun) return null;
  }
}

async function poLoad() {
  poShow('List'); poEl('poRows').innerHTML = ''; poList = null; poPt = null;
  poSay(poState.alive ? `Reading the ED list on ${poState.pc}...` : 'No work PC is listening right now. Trying...');
  try {
    const id = (await poApi('list', {})).id, j = await poWait(id, 45000);
    if (!j) return;
    if (j.status !== 'done') throw new Error(j.result && j.result.text ? j.result.text : `No work PC answered. ${poState.pc || 'The PC'} must be on, with Windows signed in.`);
    poList = j.result; poListId = id; poState.alive = true;
    poRenderRows();
  } catch (err) { poSay(err.message, true); }
}
function poFind(text) { poFindText = text; poRenderRows(); }
function poPickKind(kind) { poKind = kind; poRenderRows(); }
// TTO: also the patients already checked out, last one first
const poOutKey = (r) => r.outAt.replace(/^(\d\d)\/(\d\d)\/(\d{4})/, '$3$2$1');
const poPatients = () => poKind === 'tto' ? [...poList.rows, ...(poList.outRows || []).slice().sort((a, b) => poOutKey(b).localeCompare(poOutKey(a)))] : poList.rows;
function poRenderRows() {
  if (!poList) return;
  if (poKind === 'tto' && !poList.tto) { poEl('poRows').innerHTML = ''; poSay(`The PC helper on ${poState.pc || 'the PC'} is too old for TTO from the phone. Update it, or send the TTO on the PC.`, true); return; }
  const f = poFindText.trim().toLowerCase(), all = poPatients(), out = all.length - poList.rows.length;
  poSay(`${poList.rows.length} patients in ED${out ? ` and ${out} checked out` : ''} who arrived in the last 2 days.`);
  poEl('poRows').innerHTML = all.filter(r => !f || (r.name + ' ' + r.id).toLowerCase().includes(f)).map(r => `<button type="button" class="po-row" data-on-click="poPick" data-args="${poArgs(r.enc)}">
    ${r.outAt ? '<span class="po-tri po-out">Checked out</span>' : `<span class="po-tri po-${rwEsc((r.col || '').toLowerCase())}">${rwEsc(r.tri || 'Not recorded')}</span>`}
    <span class="po-name"><b>${rwEsc(r.name)}</b><br>${rwEsc(r.age)} ${rwEsc(r.sex)} &middot; ${rwEsc(r.id)}<br>Arrived ${rwEsc(r.at)}${r.outAt ? '<br>Checked out ' + rwEsc(r.outAt) : ''}${r.dr ? ' &middot; ' + rwEsc(r.dr) : ''}</span></button>`).join('') || '<p style="font-size:13px;">Nobody matches.</p>';
}

function poPick(enc) {
  const p = poList && poPatients().find(r => r.enc === enc);
  if (!p) return;
  if (!/^LD\d{8}$/.test(p.id)) { poSay(p.id + ' is a temporary ID. Order for this patient on the PC.', true); return; }
  poPt = p; poSets.clear(); poTests.clear(); poDrugs = []; poSay('');
  if (poKind === 'tto') {
    // drawn once per patient: the list above it grows with each tick, and new rows would lose their place under the finger
    poEl('poTtoSets').innerHTML = poList.tto.sets.map(s => `<label class="po-tick"><input type="checkbox" data-on-change="poTtoSet" data-args="${rwEsc(JSON.stringify([s.name, { thisChecked: true }]))}"> ${rwEsc(s.name)}</label>`).join('');
    poShow('Tto'); poRenderTto();
  } else { poShow('Tests'); poRenderTests(); }
  poEl('phoneOrdersModal').querySelector('.modal-form-pane').scrollTop = 0;
}
function poRenderTests() {
  poEl('poWho').textContent = `${poPt.name}, ${poPt.age} ${poPt.sex}, ${poPt.id}`;
  poEl('poSetList').innerHTML = poList.sets.map(s => `<label class="po-tick"><input type="checkbox" data-on-change="poSet" data-args="${rwEsc(JSON.stringify([s.name, { thisChecked: true }]))}"${poSets.has(s.name) ? ' checked' : ''}> ${rwEsc(s.name)}</label>`).join('');
  poEl('poTestList').innerHTML = [...poTests].map(t => `<div class="po-test"><span>${rwEsc(t)}</span><button type="button" class="btn-secondary" data-on-click="poRemove" data-args="${poArgs(t)}" aria-label="Remove ${rwEsc(t)}"><span>Remove</span></button></div>`).join('') || '<p style="font-size:13px; margin:0;">No tests yet: tick a set or add a test.</p>';
  poEl('poAdd').value = ''; poFindTest('');
  poEl('poNext').disabled = !poTests.size;
}
const poOf = (name) => (poList.sets.find(s => s.name === name) || { tests: [] }).tests;
function poSet(name, on) {
  if (on) { poSets.add(name); poOf(name).forEach(t => poTests.add(t)); }
  else {
    poSets.delete(name);
    const keep = new Set([...poSets].flatMap(poOf));   // a test another ticked set needs stays
    poOf(name).forEach(t => { if (!keep.has(t)) poTests.delete(t); });
  }
  poRenderTests();
}
function poFindTest(text) {
  const f = text.trim().toLowerCase(), m = f.length < 2 ? [] : poList.tests.filter(t => !poTests.has(t) && t.toLowerCase().includes(f));
  poEl('poAddList').innerHTML = m.slice(0, 20).map(t => `<button type="button" class="po-row" data-on-click="poAddTest" data-args="${poArgs(t)}">${rwEsc(t)}</button>`).join('')
    + (m.length > 20 ? `<p style="font-size:13px;">${m.length - 20} more. Type more of the name.</p>` : f.length > 1 && !m.length ? '<p style="font-size:13px;">No test to add has this in its name.</p>' : '');
}
function poAddTest(t) { poTests.add(t); poRenderTests(); }
function poRemove(t) { poTests.delete(t); poRenderTests(); }

// ---- TTO: the list = drugs of the ticked sets + drugs added by hand, like the TTO tab on the PC
const poDose = (d) => `${d.dose}, ${d.freq}, ${d.days} day(s)`;
function poRenderTto() {
  poEl('poTtoWho').textContent = `${poPt.name}, ${poPt.age} ${poPt.sex}, ${poPt.id}${poPt.outAt ? ' - checked out ' + poPt.outAt : ''}`;
  const box = (i, f, label, more) => `<label>${label}<input type="text" value="${rwEsc(poDrugs[i][f])}" autocomplete="off" ${more} data-on-input="poDrugEdit" data-args="${rwEsc(JSON.stringify([i, f, { thisValue: true }]))}"></label>`;
  poEl('poDrugList').innerHTML = poDrugs.map((d, i) => `<div class="po-drug"><div class="po-test"><b>${rwEsc(d.drug)}</b><button type="button" class="btn-secondary" data-on-click="poDrugRemove" data-args="[${i}]" aria-label="Remove ${rwEsc(d.drug)}"><span>Remove</span></button></div>
    <div class="po-dose">${box(i, 'dose', 'Dose', 'placeholder="1000 MG" autocapitalize="characters"')}
    <label>Frequency<select data-on-change="poDrugEdit" data-args="${rwEsc(JSON.stringify([i, 'freq', { thisValue: true }]))}">${['', ...new Set([...poList.tto.freqs, d.freq])].filter((x, n) => x || !n).map(x => `<option${x === d.freq ? ' selected' : ''}>${rwEsc(x)}</option>`).join('')}</select></label>
    ${box(i, 'days', 'Days', 'inputmode="numeric" maxlength="2"')}</div>
    <label class="po-tick"><input type="checkbox" data-on-change="poDrugEdit" data-args="${rwEsc(JSON.stringify([i, 'nm', { thisChecked: true }]))}"${d.nm ? ' checked' : ''}> Not by mouth (cream, inhaler, eye drops...)</label></div>`).join('') || '<p style="font-size:13px; margin:0;">No drugs yet: tick a set or add a drug.</p>';
  poEl('poDrugAdd').value = ''; poDrugFind('');
  poEl('poTtoNext').disabled = !poDrugs.length;
}
function poDrugEdit(i, field, value) { poDrugs[i][field] = value; }   // not drawn again: the keyboard would close
function poDrugRemove(i) { poDrugs.splice(i, 1); poRenderTto(); }
function poTtoSet(name, on) {
  if (on) poSets.add(name); else poSets.delete(name);
  poDrugs = poDrugs.filter(d => !d.set || poSets.has(d.set));
  const kept = [];
  for (const s of poList.tto.sets.filter(s => poSets.has(s.name))) for (const [drug, dose, freq, days] of s.drugs) {
    const had = poDrugs.find(d => d.drug === drug), d = { set: s.name, drug, dose, freq, days, nm: false };
    if (!had) poDrugs.push(d);
    else if (on && s.name === name && had.set !== name) kept.push(`${drug}: kept ${poDose(had)}, NOT ${poDose(d)}.`);
  }
  poSay(kept.length ? 'Same drug twice, kept once. ' + kept.join(' ') : '', kept.length > 0);
  poRenderTto();
}
function poDrugFind(text) {
  const f = text.trim().toLowerCase(), m = f.length < 2 ? [] : poList.tto.drugs.filter(t => !poDrugs.some(d => d.drug === t) && t.toLowerCase().includes(f));
  poEl('poDrugAddList').innerHTML = m.slice(0, 20).map(t => `<button type="button" class="po-row" data-on-click="poDrugPick" data-args="${poArgs(t)}">${rwEsc(t)}</button>`).join('')
    + (m.length > 20 ? `<p style="font-size:13px;">${m.length - 20} more. Type more of the name.</p>` : f.length > 1 && !m.length ? '<p style="font-size:13px;">Not in the PC\'s drug list. Drugs found there with Search eHIS are added to it.</p>' : '');
}
function poDrugPick(drug) { poDrugs.push({ set: '', drug, dose: '', freq: '', days: '', nm: false }); poRenderTto(); }

function poBack() { poPrep = null; poSay(''); if (!poEl('poConfirm').hidden) { if (poKind === 'tto') { poShow('Tto'); poRenderTto(); } else { poShow('Tests'); poRenderTests(); } } else { poPt = null; poShow('List'); poRenderRows(); } }

async function poReview() {
  const tto = poKind === 'tto', btn = poEl(tto ? 'poTtoNext' : 'poNext');
  try {
    btn.disabled = true;
    poPrep = await poApi('prepare', { listId: poListId, enc: poPt.enc, ...(tto ? { drugs: poDrugs.map(({ set, ...d }) => d) } : { tests: [...poTests] }) });
    const o = poPrep.order;   // what the server stored and the fingerprint will sign, not what this page thinks
    poEl('poOrder').innerHTML = `<p style="font-size:17px; margin:0 0 4px;"><b>${rwEsc(o.name)}</b></p><p style="margin:0 0 10px;">${rwEsc(o.age)} ${rwEsc(o.sex)} &middot; <b>${rwEsc(o.ld)}</b><br>Arrived ${rwEsc(o.at)}${o.outAt ? '<br><b>Checked out ' + rwEsc(o.outAt) + '</b>' : ''}</p>
      <ul style="margin:0 0 10px; padding-left:20px;">${tto ? o.drugs.map(d => `<li style="margin-bottom:6px;"><b>${rwEsc(d.drug)}</b><br>${rwEsc(poDose(d))}${d.nm ? '<br><b>NOT BY MOUTH</b>' : ''}</li>`).join('') : o.tests.map(t => `<li>${rwEsc(t)}</li>`).join('')}</ul>
      <p style="margin:0;">${tto ? `Releases this to <b>Pharmacy</b> under the eHIS login <b>${rwEsc(o.by)}</b>, without printing. Any eHIS warning (allergy, duplicate, dose limit) stops it and nothing is released. The doses are not checked here.</p>` : `Places the <b>URGENT</b> order, then records <b>Collection</b> and <b>Dispatch</b> (By Hand, now) under the eHIS login <b>${rwEsc(o.by)}</b>.</p>`}`;
    poEl('poTaken').hidden = tto;
    poShow('Confirm'); poSay('');
  } catch (err) { poSay(err.message, true); }
  finally { btn.disabled = !(tto ? poDrugs.length : poTests.size); }
}

async function poSend(btn) {
  const p = poPrep;
  if (!p) return;
  btn.disabled = true;
  let sent = false;
  try {
    const c = await navigator.credentials.get({ publicKey: { challenge: rwUnB64(p.challenge), userVerification: 'required', timeout: 60000,
      allowCredentials: [{ type: 'public-key', id: rwUnB64(p.credentialId), transports: ['internal'] }] } });
    poPrep = null; sent = true;
    await poApi('confirm', { id: p.id, credentialId: poB64(c.rawId), clientDataJSON: poB64(c.response.clientDataJSON),
      authenticatorData: poB64(c.response.authenticatorData), signature: poB64(c.response.signature) });
    poFollow(p.id);
  } catch (err) {
    if (sent && err instanceof TypeError) poFollow(p.id);   // the signal dropped: it may have arrived, so ask
    else poSay(err.name === 'NotAllowedError' ? 'Not confirmed. Nothing was sent.' : err.message, true);
  } finally { btn.disabled = false; }
}

async function poFollow(id) {
  poShow('Result'); poSay(''); poEl('poAgain').hidden = true;
  const box = poEl('poAnswer'), set = (text, color) => { box.textContent = text; box.style.color = color || ''; };
  set('Sent. Waiting for the PC...');
  const who = (j) => (j && j.order ? `${j.order.name}, ${j.order.ld}\n${j.order.drugs ? j.order.drugs.map(d => d.drug + ', ' + poDose(d)).join('\n') : j.order.tests.join(', ')}\n\n` : '');
  const tto = (j) => !!(j && j.order && j.order.drugs), nothing = (j) => tto(j) ? 'Nothing was released.' : 'Nothing was ordered.';
  let j = null;
  try { j = await poWait(id, 11 * 60000, (n) => set(who(n) + (!n ? 'No signal. Trying again...' : n.status === 'taken' ? (tto(n) ? 'The PC is sending the TTO. This takes up to 1 minute per drug.' : 'The PC is placing the order. This takes about 1 to 3 minutes.') : 'Waiting for the PC...'))); }
  catch (err) { j = { status: 'nosignal' }; }
  if (!j) return;
  const text = (j.result && j.result.text ? j.result.text : '').replace(/ \| /g, '\n'), red = 'var(--danger, #dc2626)';
  if (j.status === 'done') set(who(j) + 'DONE. ' + text);
  else if (j.status === 'confirm') set(who(j) + 'It was not sent. ' + nothing(j), red);
  else if (j.status === 'expired') set(who(j) + 'No PC took it within 2 minutes, so it was cancelled. ' + nothing(j), red);
  else if (j.status === 'failed') set(who(j) + 'STOPPED. ' + text, red);
  else set(who(j) + (tto(j) ? 'No answer from the PC. The medication MAY have been released: check eHIS before sending it again.' : 'No answer from the PC. The order MAY have been placed: check eHIS before ordering again.'), red);
  if (j.id) sessionStorage.setItem('po_read', j.id);
  poEl('poAgain').hidden = false;
}
