/* =======================================================
   SERIAL CHART FOR ROUTINE INVESTIGATIONS (BOR.HDU.SEJ/09)
   Results come from eHIS ("Events in 24 Hrs" of the newest chart) through the
   work PC's helper (eddoc-ehis://labs/<nonce> -> clipboard "EHIS-LABS:{json}"),
   (on a phone: from the Results tracker, getSerialFromTracker),
   are kept per patient (RN) on this device for 72 hours after the last change, and
   are stamped onto the blank A4 form (11 result columns per page).
   ======================================================= */
const SERIAL_PREFIX = 'ed_serial_';
const SERIAL_TTL_MS = 72 * 3600 * 1000;   // long enough to span an ED stay or boarding, then gone
const SERIAL_COLS_PER_PAGE = 11;

// Form rows top to bottom: [key, label on the form, group]
const SERIAL_ROWS = [
  ['TWC', 'TWC', 'FBC'], ['NEU', 'NEU', 'FBC'], ['LYMP', 'LYMP', 'FBC'], ['HB', 'HB', 'FBC'],
  ['MCV', 'MCV', 'FBC'], ['MCH', 'MCH', 'FBC'], ['HCT', 'HCT', 'FBC'], ['PLT', 'PLT', 'FBC'],
  ['CRP', 'CRP', 'FBC'], ['ESR', 'ESR', 'FBC'], ['RETICS', 'RETICS', 'FBC'],
  ['NA', 'NA', 'RP'], ['K', 'K', 'RP'], ['CL', 'CHLORIDE', 'RP'], ['UREA', 'UREA', 'RP'],
  ['CREAT', 'CREAT', 'RP'], ['URIC', 'URIC ACID', 'RP'], ['CA', 'CA', 'RP'], ['PHOS', 'PHOS', 'RP'], ['MG', 'MG', 'RP'],
  ['FBS', 'FBS', 'GLU'], ['RBS', 'RBS', 'GLU'], ['HBA1C', 'HBA1c', 'GLU'],
  ['TB', 'TB', 'LFT'], ['DB', 'DB', 'LFT'], ['ALT', 'ALT', 'LFT'], ['ALP', 'ALP', 'LFT'],
  ['ALBGLO', 'ALB / GLO', 'LFT'], ['AMYLASE', 'AMYLASE', 'LFT'],
  ['TG', 'TG', 'LIPID'], ['TC', 'TC', 'LIPID'], ['HDL', 'HDL', 'LIPID'], ['LDL', 'LDL', 'LIPID'],
  ['AST', 'AST', 'CE'], ['LDH', 'LDH', 'CE'], ['CK', 'CK', 'CE'],
  ['PT', 'PT', 'COAG'], ['PTT', 'PTT', 'COAG'], ['INR', 'INR', 'COAG'],
  ['BGTIME', 'TIME', 'BG'], ['BGPH', 'PH', 'BG'], ['PCO2', 'PCO2', 'BG'], ['PO2', 'PO2', 'BG'],
  ['HCO3', 'HCO3', 'BG'], ['BGGLU', 'GLU', 'BG'], ['LAC', 'LAC', 'BG'],
  ['UPH', 'PH', 'URINE'], ['ULEU', 'LEU', 'URINE'], ['UNIT', 'NIT', 'URINE'], ['UPROT', 'PROT', 'URINE'],
  ['UGLU', 'GLU', 'URINE'], ['UKET', 'KETONE', 'URINE'], ['UERY', 'ERYTH', 'URINE'], ['UCS', 'C&S', 'URINE']
];

// eHIS label -> [key, part]. eHIS truncates labels ("White Cell Coun"), so match the start.
// Urine dipstick labels (TP, Blood, Ph...) only count inside a urine panel.
const SERIAL_MAP = [
  [/^white cell/i, 'TWC'], [/^neutrophil coun/i, 'NEU', 'abs'], [/^neutrophil %/i, 'NEU', 'pct'],
  [/^lymphocyte coun/i, 'LYMP', 'abs'], [/^lymphocyte %/i, 'LYMP', 'pct'],
  [/^hba1c/i, 'HBA1C'], [/^(hb|haemoglobin|hemoglobin)\b/i, 'HB'], [/^mcv$/i, 'MCV'], [/^mch$/i, 'MCH'],
  [/^(haematocrit|hematocrit|hct)$/i, 'HCT'], [/^(plt|platelet)/i, 'PLT'], [/^crp/i, 'CRP'], [/^esr/i, 'ESR'],
  [/^retic/i, 'RETICS'], [/^(na\+?|sodium)$/i, 'NA'], [/^(k\+?|potassium)$/i, 'K'], [/^(cl-?|chloride)$/i, 'CL'],
  [/^urea$/i, 'UREA'], [/^creat(inine)?$/i, 'CREAT'], [/^uric/i, 'URIC'], [/^(ca|calcium)$/i, 'CA'],
  [/^(po4|phos)/i, 'PHOS'], [/^(mg|magnesium)$/i, 'MG'], [/^(fbs|fasting)/i, 'FBS'], [/^(rbs|random)/i, 'RBS'],
  [/^(bilirubin tot|total bilirubin|tb$)/i, 'TB'], [/^(bilirubin dir|direct bilirubin|db$)/i, 'DB'],
  [/^alt$/i, 'ALT'], [/^alp$/i, 'ALP'], [/^albumin$/i, 'ALBGLO', 'a'], [/^globulin$/i, 'ALBGLO', 'b'],
  [/^amy/i, 'AMYLASE'], [/^(tg|trigly)/i, 'TG'], [/^(tc$|total chol|cholesterol)/i, 'TC'], [/^hdl/i, 'HDL'],
  [/^ldl/i, 'LDL'], [/^ast$/i, 'AST'], [/^ldh$/i, 'LDH'], [/^(ck|creatine kinase)$/i, 'CK'],
  [/^pt$/i, 'PT'], [/^a?ptt$/i, 'PTT'], [/^inr$/i, 'INR']
];
const SERIAL_URINE_MAP = [
  [/^ph/i, 'UPH'], [/^leuc/i, 'ULEU'], [/^nitrite/i, 'UNIT'], [/^(tp|protein)/i, 'UPROT'],
  [/^gluc/i, 'UGLU'], [/^ketone/i, 'UKET'], [/^(blood|ery)/i, 'UERY']
];

function serialKeyFor(label, panel) {
  const map = /urine|feme/i.test(panel) ? SERIAL_URINE_MAP : SERIAL_MAP;
  for (const [re, key, part] of map) if (re.test(label)) return { key, part: part || '' };
  return null;
}

// "12.06 X10^9/L (4~10) Abnormal" -> "12.06"; "Light Yellow" stays; "> 90 (~)" -> ">90"
function serialValue(raw) {
  const v = String(raw || '').replace(/\s*Abnormal\s*$/i, '').replace(/\s*\([^)]*~[^)]*\)\s*$/, '').trim();
  const m = /^([<>]=?)?\s*(-?\d+(?:\.\d+)?)(?:\s|$)/.exec(v);
  return m ? (m[1] || '') + m[2] : v;
}

function serialPad(n) { return String(n).padStart(2, '0'); }
function serialStamp(d) { return `${d.getFullYear()}-${serialPad(d.getMonth() + 1)}-${serialPad(d.getDate())}T${serialPad(d.getHours())}:${serialPad(d.getMinutes())}`; }
function serialParse(at) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/.exec(at || '');
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) : null;
}
function serialDateText(at) { const d = serialParse(at); return d ? `${serialPad(d.getDate())}/${serialPad(d.getMonth() + 1)}/${d.getFullYear()}` : ''; }
function serialTimeText(at) { return (at || '').slice(11, 16); }

// Rows from the helper -> [{at, key, value}] (mapped, parts merged) + [{at, label, value}] (not on the form).
// Rows are the page's table cells: ["06:31"] time, ["Haematology"] / ["FBC"] headings, ["", label, value] results.
// Times carry no date: a time later than the PC's clock ("now") is from yesterday. The PC clock can run
// a few minutes behind eHIS (seen: 1 min), so up to 15 min ahead still counts as today.
// The Results tracker's rows (trackerLabs) carry the date: ["2026-11-25 06:31"].
function parseSerialRows(rows, now) {
  const nowD = serialParse(now) || new Date();
  const parts = new Map();
  const others = [];
  let at = '', panel = '';
  for (const rawCells of rows || []) {
    if (!Array.isArray(rawCells)) continue;
    // the helper strips tags only: eHIS writes "&nbsp&nbsp;" (no semicolon) and "&amp;"
    const cells = rawCells.map(c => String(c || '').replace(/&nbsp;?/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim());
    const filled = cells.filter(c => c);
    if (filled.length === 1 && cells.length <= 2) {
      const t = /^(\d{1,2}):(\d\d)$/.exec(filled[0]);
      if (t) {
        const d = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate(), +t[1], +t[2]);
        if (d - nowD > 15 * 60 * 1000) d.setDate(d.getDate() - 1);
        at = serialStamp(d); panel = '';
      } else if (/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(filled[0])) { at = filled[0].replace(' ', 'T'); panel = ''; }
      else panel = filled[0];
      continue;
    }
    if (cells.length < 3 || !at) continue;
    const label = cells[1], raw = cells.slice(2).join(' ').trim();
    if (!label || !raw || /^result text/i.test(raw)) continue;   // e.g. VBGC: "Refer to Gem Web Plus"
    const value = serialValue(raw);
    const hit = serialKeyFor(label, panel);
    if (!hit) { others.push({ at, label, value }); continue; }
    const id = at + '|' + hit.key;
    if (!parts.has(id)) parts.set(id, { at, key: hit.key, p: {} });
    parts.get(id).p[hit.part] = value;
  }
  // eHIS can list the halves of one result under different times (Albumin 05:31, Globulin 05:26):
  // a lone half joins the other half of the same test within 2 h, at the earlier time.
  const list = [...parts.values()].sort((a, b) => a.at.localeCompare(b.at));
  for (const x of list) {
    const half = Object.keys(x.p);
    if (x.gone || half.length !== 1 || !half[0]) continue;
    const y = list.find(o => o !== x && !o.gone && o.key === x.key && !(half[0] in o.p) &&
      Math.abs(serialParse(o.at) - serialParse(x.at)) <= 2 * 3600 * 1000);
    if (y) { Object.assign(x.p, y.p); y.gone = true; x.also = (x.also || []).concat(y.at); }
  }
  const results = list.filter(x => !x.gone).map(({ at, key, p, also }) => {
    const value = serialJoin(key, p);
    return also ? { at, key, value, also } : { at, key, value };
  });
  return { results, others };
}

// Two-part results as printed: NEU/LYMP "abs (pct%)", ALB/GLO "a/b"; others are one value
function serialJoin(key, p) {
  if (key === 'NEU' || key === 'LYMP') return p.abs && p.pct ? `${p.abs} (${p.pct}%)` : (p.abs || (p.pct ? p.pct + '%' : ''));
  if (key === 'ALBGLO') return `${p.a || ''}/${p.b || ''}`;
  return p[''] || '';
}

// Place results into columns. A result joins the first column that started at most 24 h
// before it and has no value for that test yet; a repeat of the same test opens a new
// column (with the repeat's own date/time on top). Results sharing a `draw` id (one blood
// gas) move as one: all into a column lacking every one of them. Already imported results are skipped.
function mergeSerialResults(cols, results) {
  let added = 0, skipped = 0;
  const draws = new Map(), emptied = new Set();
  for (const r of [...results].sort((a, b) => a.at.localeCompare(b.at))) {
    // halves imported apart by an older build ("/36" and "37/"): drop the stray half, then
    // the result whose time is already on the chart is refreshed instead of skipped.
    // Only imported cells (src set) are touched; typed ones have no src.
    for (const a of r.also || []) for (const c of cols) {
      if (c.src && c.src[r.key] === a) { delete c.cells[r.key]; delete c.src[r.key]; emptied.add(c); }
    }
    const had = cols.find(c => c.src && c.src[r.key] === r.at);
    if (had) {
      if (had.cells[r.key] !== r.value && r.also) { had.cells[r.key] = r.value; added++; } else skipped++;
      continue;
    }
    const id = r.draw || r.at + '|' + r.key;
    if (!draws.has(id)) draws.set(id, []);
    draws.get(id).push(r);
  }
  for (const rs of draws.values()) {
    const at = rs[0].at;
    const t = serialParse(at);
    let col = cols.find(c => {
      const s = serialParse(c.at);
      return s && t >= s && t - s < 24 * 3600 * 1000 && rs.every(r => !c.cells[r.key]);
    });
    if (!col) {
      col = { at, date: serialDateText(at), time: serialTimeText(at), cells: {}, src: {} };
      cols.push(col);
    }
    for (const r of rs) { col.cells[r.key] = r.value; col.src[r.key] = at; added++; }
  }
  for (const c of emptied) if (!Object.keys(c.cells).length) cols.splice(cols.indexOf(c), 1);   // held only the stray half
  cols.sort((a, b) => (a.at || '').localeCompare(b.at || ''));
  return { added, skipped };
}

// GEMweb blood gases from the helper: [{at, src: VENOUS|ARTERIAL, pid, name, v: {PH, PCO2, ...}}].
// Staff key the RN as LD00123456, LD123456 or 123456, so IDs are compared as digits without
// leading zeros; anything else (other numbers, blank IDs) is not this patient's and is dropped.
const SERIAL_GAS = [['PH', 'BGPH'], ['PCO2', 'PCO2'], ['PO2', 'PO2'], ['HCO3-(C)', 'HCO3'], ['GLU', 'BGGLU'], ['LAC', 'LAC']];
function gemIdDigits(id) { return String(id || '').trim().replace(/^[A-Za-z]+/, '').replace(/^0+/, ''); }
// acc: this patient's eHIS specimen numbers (helper 2026.12.6.2+) - staff often scan the VBG/ABG
// order label, into the ID box or a name box, so the gas carries that number even when the RN is mistyped.
function parseGemGases(gas, rn, acc) {
  const want = gemIdDigits(rn), results = [], who = new Set();
  const mineAcc = new Set((Array.isArray(acc) ? acc : []).map(a => String(a).trim()).filter(Boolean));
  let count = 0;
  for (const g of Array.isArray(gas) ? gas : []) {
    if (!g || !want) continue;
    const byId = gemIdDigits(g.pid) === want || mineAcc.has(String(g.pid || '').trim());
    if ((!byId && !String(g.name || '').split(/\s+/).some(w => mineAcc.has(w))) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(g.at || '')) continue;
    const draw = 'gas|' + g.at;
    const vals = SERIAL_GAS.filter(([n]) => g.v && g.v[n]).map(([n, key]) => ({ at: g.at, key, value: String(g.v[n]), draw }));
    if (!vals.length) continue;
    count++;
    who.add(`${g.pid} ${g.name || ''}`.trim() + (byId ? '' : ' - not this RN, matched by its eHIS order number'));
    results.push({ at: g.at, key: 'BGTIME', value: serialTimeText(g.at) + (/arterial/i.test(g.src || '') ? ' ABG' : ''), draw }, ...vals);
  }
  return { results, count, who: [...who] };
}

// ---- Results tracker (21-results-watch.js) -> the same rows and gases as the helper's "labs" answer ----
// ev = [["yyyy-MM-dd HH:mm", panel, [[test, value], ...]], ...]; stateAt = the PC's clock at that check.
// The PC dates a result more than 5 min ahead of its own clock as yesterday (ehis-watch.ps1, Summary), so one that
// looks almost 24 h old can be new: it goes to `unsure`, not onto the chart. Gases carry their own date.
const SERIAL_TRACKER_GAS = { pH: 'PH', pCO2: 'PCO2', pO2: 'PO2', HCO3: 'HCO3-(C)', Glucose: 'GLU', Lactate: 'LAC' };
function trackerLabs(ev, stateAt) {
  const pcNow = serialParse(String(stateAt || '').slice(0, 16)), rows = [], gas = [], unsure = [];
  for (const [when, panel, tests] of ev || []) {
    const at = String(when).replace(' ', 'T'), who = (tests || []).find(t => t[0] === 'GEMweb patient');
    if (who) {
      const v = {};
      for (const [name, value] of tests) if (SERIAL_TRACKER_GAS[name]) v[SERIAL_TRACKER_GAS[name]] = serialValue(value);
      gas.push({ at, src: panel === 'ABG' ? 'ARTERIAL' : panel, pid: who[1], name: '', v });
    } else if (pcNow && pcNow - serialParse(at) >= (23 * 60 + 45) * 60 * 1000) unsure.push(`${at.slice(11)} ${panel}`);
    else rows.push([when], [panel], ...(tests || []).map(([name, value]) => ['', name, value]));
  }
  return { rows, gas, unsure };
}

// ---- Baseline: eHIS Flow Sheet (helper "base" mode, eddoc-ehis://base/<nonce>/<RN>) ----
// The helper sends this patient's lab results as [at, code, name, value, visitAt, range]
// (dates dd/mm/yyyy HH:mm, range "lo - hi"). eHIS result codes -> [row, part];
// blood gas and urine rows have no entry, so they never get a baseline.
const SERIAL_BASE_CODES = {
  HWBC: ['TWC'], NEUTCO: ['NEU', 'abs'], NEUTP: ['NEU', 'pct'], LYMCO: ['LYMP', 'abs'], LYMP: ['LYMP', 'pct'],
  HGB: ['HB'], MCV: ['MCV'], MCH: ['MCH'], HCT: ['HCT'], PLT: ['PLT'], 'C-REACTIVE': ['CRP'],
  NA: ['NA'], K: ['K'], CLORIDE: ['CL'], UREA: ['UREA'], CREATININE: ['CREAT'], CALCIUM: ['CA'], PO4: ['PHOS'], MG: ['MG'],
  FBS: ['FBS'], RBS: ['RBS'], HBA1C: ['HBA1C'], BILT: ['TB'], DBIL: ['DB'], ALT: ['ALT'], ALP: ['ALP'],
  ALB: ['ALBGLO', 'a'], GLO: ['ALBGLO', 'b'], TG: ['TG'], CHOL: ['TC'], HDL: ['HDL'], LDL: ['LDL'],
  AST: ['AST'], LDH: ['LDH'], CK: ['CK'], PTIME: ['PT'], PTT: ['PTT'], INR: ['INR']
};
// shortcut: codes of these were not seen on a real chart yet, so they match by name; add the code once seen
const SERIAL_BASE_NAMES = [[/^(erythrocyte sed|esr)/i, 'ESR'], [/^retic/i, 'RETICS'], [/^uric/i, 'URIC'], [/^amylase/i, 'AMYLASE']];

function serialFromDmy(s) {
  const m = /^(\d\d)\/(\d\d)\/(\d{4}) (\d\d):(\d\d)$/.exec(String(s || '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}` : '';
}
// eHIS writes "Abnormal" exactly when a value is outside its range (checked against eHIS, 40/40)
function serialOutOfRange(value, range) {
  const x = parseFloat(String(value).replace(/^[<>]=?/, ''));
  const m = /^\s*(-?[\d.]*)\s*-\s*(-?[\d.]*)\s*$/.exec(range || '');
  if (isNaN(x) || !m) return false;
  return (m[1] !== '' && x < +m[1]) || (m[2] !== '' && x > +m[2]);
}

// This visit starts at the earliest visit/admission time of any result from the chart's first
// column on (ED and ward encounters count as one stay). The chart's times come from "Events in 24 Hrs",
// which can be minutes later than the Flow Sheet's time for the same result (seen 12:41 vs 12:38),
// so results up to 6 h before the first column count too. A test whose FIRST result this visit is
// abnormal gets its latest result from before that start, whatever its value or age.
function pickSerialBaselines(cells, firstAt) {
  const rs = [];
  for (const c of Array.isArray(cells) ? cells : []) {
    if (!Array.isArray(c)) continue;
    let map = SERIAL_BASE_CODES[c[1]];
    if (!map) { const n = SERIAL_BASE_NAMES.find(([re]) => re.test(c[2] || '')); if (n) map = [n[1]]; }
    const at = serialFromDmy(c[0]), value = serialValue(c[3]);
    if (!map || !at || !value) continue;
    rs.push({ at, key: map[0], part: map[1] || '', value, visit: serialFromDmy(c[4]) || at, abn: serialOutOfRange(value, c[5]) });
  }
  const from = firstAt && serialParse(firstAt) ? serialStamp(new Date(serialParse(firstAt) - 6 * 3600 * 1000)) : '';
  const now = from ? rs.filter(r => r.at >= from) : [];
  if (!now.length) return { start: '', base: {}, abnormal: [] };
  const start = now.reduce((a, r) => (r.visit < a ? r.visit : a), now[0].visit);
  const base = {}, abnormal = [];
  for (const key of new Set(now.map(r => r.key))) {
    const mine = rs.filter(r => r.key === key);
    const firstAbn = [...new Set(mine.map(r => r.part))].some(p => {
      const f = mine.filter(r => r.part === p && r.at >= start).sort((a, b) => a.at.localeCompare(b.at))[0];
      return f && f.abn;
    });
    if (!firstAbn) continue;
    abnormal.push(key);
    const before = mine.filter(r => r.at < start).sort((a, b) => b.at.localeCompare(a.at));
    if (!before.length) continue;
    const at = before[0].at, t = serialParse(at), p = {};
    // halves of one draw can carry slightly different times (see parseSerialRows)
    for (const r of before) if (!(r.part in p) && t - serialParse(r.at) <= 2 * 3600 * 1000) p[r.part] = r.value;
    const d = serialParse(at);
    base[key] = { v: serialJoin(key, p), d: `${serialPad(d.getDate())}/${serialPad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)}` };
  }
  return { start, base, abnormal };
}

// ---- Storage: one record per patient RN, dropped 72 hours after its last change ----
let serialState = null;

function serialStorageKey(rn) { return SERIAL_PREFIX + (rn || '_').replace(/\s+/g, '').toUpperCase(); }

function loadSerialChart(rn) {
  try {
    const s = JSON.parse(storageGet(serialStorageKey(rn)) || 'null');
    if (s && Array.isArray(s.cols)) return s;
  } catch (e) { /* unreadable record: start fresh */ }
  return null;
}

function saveSerialChart() {
  if (!serialState) return;
  const key = serialStorageKey(serialState.rn);
  if (serialState.storedAs && serialState.storedAs !== key) {
    try { localStorage.removeItem(serialState.storedAs); } catch (e) {}
  }
  serialState.savedAt = Date.now();
  serialState.storedAs = key;
  storageSet(key, JSON.stringify(serialState));
}

// Runs on load, when the form opens, every minute and when the tab comes back into view,
// so an expired chart goes even from a tab left open, not only when ED Doc is reopened.
function purgeOldSerialCharts() {
  try {
    Object.keys(localStorage).filter(k => k.startsWith(SERIAL_PREFIX)).forEach(k => {
      let s = null;
      try { s = JSON.parse(localStorage.getItem(k)); } catch (e) {}
      if (!s || !(Date.now() - (s.savedAt || 0) < SERIAL_TTL_MS)) localStorage.removeItem(k);
    });
  } catch (e) { /* storage blocked: nothing kept anyway */ }
  // The chart held in memory expires with its record: it must not be shown or saved back.
  if (serialState && serialState.savedAt && !(Date.now() - serialState.savedAt < SERIAL_TTL_MS)) {
    serialState = null;
    const modal = document.getElementById('serialModal');
    if (modal && modal.classList.contains('active')) closeSerialModal();
  }
}

function wipeSerialCharts() {
  try { Object.keys(localStorage).filter(k => k.startsWith(SERIAL_PREFIX)).forEach(k => localStorage.removeItem(k)); } catch (e) {}
  serialState = null;
}

function newSerialState(rn, name, ic) { return { rn: rn || '', name: name || '', ic: ic || '', cols: [], others: [] }; }

// ---- Modal ----
function openSerialModal() {
  ensurePdfLibraries();
  purgeOldSerialCharts();
  const rn = document.getElementById('patientHospitalID')?.value.trim() || '';
  const name = document.getElementById('patientName')?.value.trim() || '';
  const ic = document.getElementById('patientID')?.value.trim() || '';
  if (!serialState || (rn && serialStorageKey(rn) !== serialStorageKey(serialState.rn))) {
    serialState = (rn && loadSerialChart(rn)) || newSerialState(rn, name, ic);
  }
  renderSerialForm();
  refreshSerialPreview();
  const modal = document.getElementById('serialModal');
  modal.classList.add('active');
  openModalA11y(modal);
}

function closeSerialModal() {
  const modal = document.getElementById('serialModal');
  modal.classList.remove('active');
  closeModalA11y(modal);
}

function renderSerialForm() {
  const s = serialState;
  document.getElementById('serial_name').value = s.name || '';
  document.getElementById('serial_rn').value = s.rn || '';
  document.getElementById('serial_ic').value = s.ic || '';
  const cols = s.cols;
  const base = s.base || {};
  const hasBase = serialHasBase(base);
  let html = '<thead><tr><th class="serial-rowhead">IX</th>' + (hasBase ? '<th class="serial-basehead">BASELINE</th>' : '');
  cols.forEach((c, i) => {
    html += `<th><input data-col="${i}" data-field="date" value="${escapeHtml(c.date)}" aria-label="Column ${i + 1} date" placeholder="DD/MM/YYYY">` +
      `<input data-col="${i}" data-field="time" value="${escapeHtml(c.time)}" aria-label="Column ${i + 1} time" placeholder="HH:MM">` +
      `<button type="button" class="serial-del" data-del="${i}" aria-label="Delete column ${i + 1}">&times;</button></th>`;
  });
  html += '</tr></thead><tbody>';
  let group = '';
  for (const [key, label, g] of SERIAL_ROWS) {
    const first = g !== group; group = g;
    html += `<tr${first ? ' class="serial-group"' : ''}><th class="serial-rowhead">${first ? `<b>${escapeHtml(g)}</b> ` : ''}${escapeHtml(label)}</th>`;
    if (hasBase) {
      const b = base[key] || {};
      html += `<td class="serial-base"><input data-base="${key}" data-field="v" value="${escapeHtml(b.v || '')}" aria-label="${escapeHtml(g + ' ' + label)} baseline">` +
        `<input data-base="${key}" data-field="d" value="${escapeHtml(b.d || '')}" aria-label="${escapeHtml(g + ' ' + label)} baseline date"></td>`;
    }
    cols.forEach((c, i) => {
      html += `<td><input data-col="${i}" data-key="${key}" value="${escapeHtml(c.cells[key] || '')}" aria-label="${escapeHtml(g + ' ' + label)} column ${i + 1}"></td>`;
    });
    html += '</tr>';
  }
  html += '</tbody>';
  // every value from eHIS or storage went through escapeHtml; keys and indexes are our own constants
  document.getElementById('serialGrid').innerHTML = html;
  document.getElementById('serialEmpty').style.display = cols.length || hasBase ? 'none' : '';
  const pages = Math.max(1, Math.ceil(cols.length / serialPerPage(base)));
  document.getElementById('serialCount').textContent = `${cols.length} column${cols.length === 1 ? '' : 's'} \u2022 ${pages} page${pages === 1 ? '' : 's'}`;
  const asOf = document.getElementById('serialAsOf');
  asOf.hidden = !s.asOf;
  asOf.textContent = s.asOf ? s.asOf.text : '';
  asOf.style.color = s.asOf && s.asOf.old ? 'var(--danger, #dc2626)' : 'var(--muted)';
  const others = s.others || [];
  const box = document.getElementById('serialOthers');
  box.style.display = others.length ? '' : 'none';
  document.getElementById('serialOthersCount').textContent = others.length;
  document.getElementById('serialOthersList').innerHTML = others
    .map(o => `<li>${escapeHtml(serialDateText(o.at) + ' ' + serialTimeText(o.at))} \u2014 ${escapeHtml(o.label)}: <b>${escapeHtml(o.value)}</b></li>`).join('');
}

function onSerialGridInput(e) {
  const el = e.target;
  if (serialState && el.dataset && el.dataset.base) {
    const base = serialState.base || (serialState.base = {});
    const b = base[el.dataset.base] || (base[el.dataset.base] = { v: '', d: '' });
    b[el.dataset.field] = el.value.trim();
    if (!b.v && !b.d) delete base[el.dataset.base];
    saveSerialChart();
    debouncedSerialRefresh();
    return;
  }
  if (!serialState || !el.dataset || el.dataset.col === undefined) return;
  const col = serialState.cols[+el.dataset.col];
  if (!col) return;
  if (el.dataset.key) {
    const v = el.value.trim();
    if (v) col.cells[el.dataset.key] = v; else delete col.cells[el.dataset.key];
    delete col.src[el.dataset.key];   // typed by hand: a later import of that result goes to a new column
  } else if (el.dataset.field) {
    col[el.dataset.field] = el.value.trim();
    const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(col.date || ''), t = /^(\d{1,2}):(\d\d)$/.exec(col.time || '');
    if (d && t) col.at = serialStamp(new Date(+d[3], d[2] - 1, +d[1], +t[1], +t[2]));
  }
  saveSerialChart();
  debouncedSerialRefresh();
}

function onSerialParticulars() {
  if (!serialState) return;
  serialState.name = document.getElementById('serial_name').value.trim();
  serialState.rn = document.getElementById('serial_rn').value.trim();
  serialState.ic = document.getElementById('serial_ic').value.trim();
  saveSerialChart();
  debouncedSerialRefresh();
}

function addSerialColumn() {
  if (!serialState) serialState = newSerialState();
  const at = serialStamp(new Date());
  serialState.cols.push({ at, date: serialDateText(at), time: serialTimeText(at), cells: {}, src: {} });
  saveSerialChart();
  renderSerialForm();
  refreshSerialPreview();
}

function deleteSerialColumn(i) {
  const col = serialState && serialState.cols[i];
  if (!col) return;
  const before = JSON.stringify(serialState);
  serialState.cols.splice(i, 1);
  saveSerialChart();
  renderSerialForm();
  refreshSerialPreview();
  if (Object.keys(col.cells).length) serialOfferUndo(`Deleted the ${col.date} ${col.time} column`, before);
}

// Undo in the toast instead of "Are you sure?": the chart as it was goes back, on screen and on this device.
function serialOfferUndo(message, before) {
  showToast(message, 8000, { label: 'Undo', run: () => {
    serialState = JSON.parse(before);
    saveSerialChart();
    renderSerialForm();
    refreshSerialPreview();
    showToast('Undone', 2000);
  } });
}

function clearSerialPatient() {
  if (!serialState) return;
  const before = JSON.stringify(serialState);
  try { localStorage.removeItem(serialState.storedAs || serialStorageKey(serialState.rn)); } catch (e) {}
  serialState = newSerialState();
  renderSerialForm();
  refreshSerialPreview();
  serialOfferUndo('Serial chart cleared', before);
}

function getSerialLabs() {
  if (!/Windows/.test(navigator.userAgent)) return getSerialFromTracker();   // no PC helper (same rule as Get from eHIS)
  return ehisRequest('labs', document.getElementById('btnSerialLabs'), 'Get Ix from eHIS/Gemweb', applyEhisLabs);
}

// On a phone: the chart's patient from the account's Results tracker (eHIS and GEMweb, last 24 h, read by the
// linked work PC every 5 min). Same rows, columns and "already on the chart" rule as on a work PC.
async function getSerialFromTracker() {
  const ldOf = (rn) => mpLd({ fields: { values: { patientHospitalID: rn } } });
  const chartLd = () => ldOf(serialState && serialState.rn);
  const ld = chartLd();
  if (!ld) { showToast('Type the patient\'s RN (e.g. LD12345678) in Patient Demographic first.', 5000); return; }
  if (!rwSignedIn()) { showToast('Sign in first (Account): on a phone, results come from your results-tracker PC.', 6000); return; }
  let st;
  try { st = await rwApi('state'); } catch (err) { showToast('Could not load the results: ' + err.message, 6000); return; }
  if (chartLd() !== ld) return;   // another patient's chart was opened meanwhile
  if (!st) { showToast('No results-tracker PC is linked to this account (eHIS > Results tracker).', 7000); return; }
  rwState = st; rwRender();
  const item = st.items && st.items[ld];
  const at = String(st.at || ''), time = `${serialDateText(at.slice(0, 16)).slice(0, 5)} ${serialTimeText(at)}`;
  if (!item || item.err) {
    showToast(st.err || (item && item.err) ? `Nothing added: the tracker PC could not read ${ld} (${st.err || item.err}).`
      : `Nothing added: the tracker PC has not read ${ld} yet${at ? ` (last check ${time})` : ''}. With this RN in Patient Demographic it does so on its next check, within 5 min; then press again.`, 9000);
    return;
  }
  // the name typed on this page for this RN must be eHIS's, as in the Results tracker
  const page = (id) => document.getElementById(id)?.value.trim() || '';
  const bad = rwNameCheck(item, (ldOf(page('patientHospitalID')) === ld && page('patientName')) || serialState.name);
  if (bad) { showToast('Nothing added: ' + bad + '.', 9000); return; }
  const old = !st.linked || !(Date.now() - new Date(at).getTime() <= RW_STALE_MIN * 60000);
  const { rows, gas, unsure } = trackerLabs(item.ev, at);
  const notes = [`Results as of ${time} (${st.pc || 'tracker PC'}), last 24 h.`];
  if (old) notes.push('The PC has stopped checking: newer results are missing.');
  if (st.gasErr) notes.push('Blood gases could not be read.');
  if (unsure.length) notes.push(`Not added, could be from today or yesterday: ${unsure.join(', ')}. Check in eHIS, or press again in 15 min.`);
  serialState.rn = ld;   // "LD 00123456" as typed is the same chart
  applyEhisLabs({ ...item.demo, name: item.name, hospitalId: ld, rows, gas, acc: gas.map(g => g.pid),   // acc: the PC already matched these gases to the RN
    asOf: { text: notes.join(' '), old: old || !!st.gasErr || unsure.length > 0 } });
}

function serialHasBase(base) { return Object.values(base || {}).some(b => b && (b.v || b.d)); }
// the baseline column takes one of the 11 result columns on every page
function serialPerPage(base) { return serialHasBase(base) ? SERIAL_COLS_PER_PAGE - 1 : SERIAL_COLS_PER_PAGE; }

// Looks up the chart's own patient (RN), never whichever chart is open in eHIS.
function getSerialBaseline() {
  const rn = ((serialState && serialState.rn) || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{6,10}$/.test(rn)) { showToast('Baseline needs the patient\'s RN (e.g. LD00001234) on the chart.', 6000); return; }
  if (!serialState.cols.some(c => c.at)) { showToast('Press Get Ix from eHIS/Gemweb first: baselines are for this visit\'s results.', 6000); return; }
  return ehisRequest('base', document.getElementById('btnSerialBase'), 'Get baseline', applyEhisBase,
    () => showToast('No answer from eHIS. This needs PC helper 2026.12.6.1 or newer (eHIS > PC helper), with eHIS open on this PC.', 8000), '/' + rn);
}

function applyEhisBase(d) {
  if (!serialState || serialStorageKey(d.hospitalId) !== serialStorageKey(serialState.rn)) {
    showToast('eHIS answered for a different patient - nothing added.', 6000);
    return;
  }
  const firstAt = serialState.cols.map(c => c.at).filter(Boolean).sort()[0] || '';
  const { start, base, abnormal } = pickSerialBaselines(d.cells, firstAt);
  if (!start) { showToast('eHIS has no lab results for this visit yet.', 6000); return; }
  const mine = serialState.base || (serialState.base = {});
  let added = 0;
  for (const [k, b] of Object.entries(base)) if (!mine[k] || !mine[k].v) { mine[k] = b; added++; }   // typed or earlier values stay
  const label = k => (SERIAL_ROWS.find(r => r[0] === k) || [k, k])[1];
  const none = abnormal.filter(k => !base[k]).map(label);
  saveSerialChart();
  renderSerialForm();
  refreshSerialPreview();
  showToast((abnormal.length ? `${added} baseline${added === 1 ? '' : 's'} added (results before ${serialDateText(start)} ${serialTimeText(start)}).` : 'No abnormal first results this visit, so no baseline needed.') +
    (none.length ? ` No earlier result for: ${none.join(', ')}.` : '') +
    (d.more ? ' This patient has a very long eHIS history: the oldest results were not read, so some tests may show no baseline.' : ''), 9000);
}

// Results always belong to the chart they came from: the eHIS patient (name, IC, RN)
// replaces whoever the form showed, and that patient's saved chart is continued.
function applyEhisLabs(d) {
  const rn = d.hospitalId || '';
  if (!serialState || serialStorageKey(rn) !== serialStorageKey(serialState.rn)) {
    serialState = loadSerialChart(rn) || newSerialState(rn);
  }
  serialState.rn = rn;
  serialState.asOf = d.asOf || null;   // from the tracker: how old the results are (a work PC reads eHIS live)
  serialState.name = d.name || serialState.name;
  serialState.ic = d.nric || d.altId || serialState.ic;
  const { results, others } = parseSerialRows(d.rows, d.now);
  const gas = parseGemGases(d.gas, rn, d.acc);
  const { added, skipped } = mergeSerialResults(serialState.cols, results.concat(gas.results));
  const seen = new Set((serialState.others || []).map(o => o.at + '|' + o.label));
  serialState.others = (serialState.others || []).concat(others.filter(o => !seen.has(o.at + '|' + o.label)));
  saveSerialChart();
  renderSerialForm();
  refreshSerialPreview();
  // the GEMweb name is shown so a wrong-patient match (same digits) is easy to spot
  const gasNote = d.asOf ? (gas.count ? ` Blood gas: ${gas.count} (${gas.who.join('; ')}).` : '') + ' ' + d.asOf.text
    : d.gasError ? ` Blood gas: ${d.gasError}`
    : gas.count ? ` Blood gas: ${gas.count} from GEMweb (${gas.who.join('; ')}).`
      : Array.isArray(d.gas) ? ' No blood gas on GEMweb for this RN in the last 72 hours.' : '';
  showToast((results.length || others.length || gas.count
    ? `${d.name || rn}: ${added} result${added === 1 ? '' : 's'} added${skipped ? `, ${skipped} already on the chart` : ''}.`
    : `${d.name || rn}: no lab results in the last 24 hours.`) + gasNote, gasNote ? 9000 : 5000);
}

document.addEventListener('DOMContentLoaded', () => {
  purgeOldSerialCharts();
  setInterval(purgeOldSerialCharts, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) purgeOldSerialCharts(); });
  const modal = document.getElementById('serialModal');
  if (!modal) return;
  bindBackdropClose(modal, closeSerialModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('active') && !isTypingInField()) closeSerialModal();
  });
  if (!/Windows/.test(navigator.userAgent)) {
    document.getElementById('btnSerialBase').hidden = true;   // needs the PC helper
    document.getElementById('serialEmpty').textContent = 'No results yet. Press Get Ix from eHIS/Gemweb: on a phone they come from your Results tracker (last 24 h). Anything else can be typed in after Add column.';
  }
  const grid = document.getElementById('serialGrid');
  grid.addEventListener('input', onSerialGridInput);
  grid.addEventListener('click', (e) => {
    const b = e.target.closest('[data-del]');
    if (b) deleteSerialColumn(+b.dataset.del);
  });
  ['serial_name', 'serial_rn', 'serial_ic'].forEach(id => document.getElementById(id).addEventListener('input', onSerialParticulars));
});

function getSerialFormData() {
  const s = serialState || newSerialState();
  // patientName + patientHospitalID name the PDF file, as in the other forms (getSafeFilename)
  return { patientName: s.name, patientHospitalID: s.rn, name: s.name, rn: s.rn, ic: s.ic, base: { ...(s.base || {}) }, cols: s.cols.map(c => ({ date: c.date, time: c.time, cells: { ...c.cells } })) };
}

async function generateSerialPdfBlob(data) {
  await ensurePdfLibraries();
  const templateBytes = await loadPdfTemplateBytes('./assets/serial_chart.pdf');
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const template = await PDFDocument.load(templateBytes);
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const darkNavy = rgb(0.02, 0.08, 0.4);
  const warnings = [];
  // cleanFormDataForPdf turns arrays into index-keyed objects
  const cols = Object.values(data.cols || {});
  const base = data.base || {};
  const per = serialPerPage(base), skip = SERIAL_COLS_PER_PAGE - per;   // skip = 1: column 1 holds the baseline
  const pages = Math.max(1, Math.ceil(cols.length / per));

  // Grid from the template's vector lines (PyMuPDF): row tops (DATE, blank, TIME, then
  // the 54 test rows) and the 11 equal result columns (template edited so they are all 38.1pt;
  // the original had a narrow first one). Values too wide at 6pt go on two lines (see put).
  const ROW_TOP = [113.4, 125.6, 137.8, 149.9, 162.1, 174.3, 186.5, 198.7, 210.9, 223.0, 235.2, 247.4, 259.6, 271.8,
    284.0, 296.1, 308.3, 320.5, 332.7, 344.9, 357.1, 369.2, 381.4, 393.6, 405.8, 418.0, 430.2, 442.4, 454.5,
    466.7, 478.9, 491.1, 503.3, 515.5, 527.6, 539.8, 552.0, 564.2, 576.4, 588.6, 600.7, 612.9, 625.1, 637.3,
    649.5, 661.7, 673.8, 686.0, 698.2, 710.4, 722.6, 734.8, 747.0, 759.1, 771.3, 783.5, 795.7];
  const COL_X = [147.4016, 185.5405, 223.6793, 261.8182, 299.9571, 338.0959, 376.2348, 414.3736, 452.5125, 490.6514, 528.7902, 566.9291];

  for (let p = 0; p < pages; p++) {
    const [page] = await pdfDoc.copyPages(template, [0]);
    pdfDoc.addPage(page);
    const { height } = page.getSize();
    const put = (text, x, fitzY, size, maxWidth, center, label) => {
      if (!text) return;
      let s = String(text);
      const full = s;
      // a centred cell value too wide even at 6pt: two lines, split at a space ("7.7 (64.2%)")
      // or before the year of a date ("25/11/" + "2026"), whichever leaves the narrower line
      if (center === true && font.widthOfTextAtSize(s, 6) > maxWidth) {
        const cuts = [];
        for (let i = 1; i < s.length; i++) if (s[i - 1] === ' ' || (s[i - 1] === '/' && s.indexOf('/', i) < 0)) cuts.push(i);
        let best = null;
        for (const i of cuts) {
          const a = s.slice(0, i).trim(), b = s.slice(i).trim();
          const w = Math.max(font.widthOfTextAtSize(a, 6), font.widthOfTextAtSize(b, 6));
          if (!best || w < best.w) best = { a, b, w };
        }
        if (best) {
          let sz = 6;
          while (sz > 4.5 && Math.max(font.widthOfTextAtSize(best.a, sz), font.widthOfTextAtSize(best.b, sz)) > maxWidth) sz -= 0.25;
          const top = fitzY - 8.9;   // row top; rows are 12.2pt tall
          [[best.a, top + 5.4], [best.b, top + 10.9]].forEach(([line, y]) => put(line, x, y, sz, maxWidth, 'line', label));   // 'line': centred, never split again
          return;
        }
      }
      while (size > 5 && font.widthOfTextAtSize(s, size) > maxWidth) size -= 0.25;
      while (s.length > 1 && font.widthOfTextAtSize(s, size) > maxWidth) s = s.slice(0, -1);
      if (s !== full) warnings.push(pdfCutWarning(`${label} "${full}"`));
      const w = font.widthOfTextAtSize(s, size);
      page.drawText(s, { x: center ? x + (maxWidth - w) / 2 : x, y: height - fitzY, size, font, color: darkNavy });
    };
    put((data.name || '').toUpperCase(), 69, 90, 9, 212, false, 'Name');
    put(data.rn || '', 334, 84.3, 9, 230, false, 'RN');
    put(data.ic || '', 330, 101.3, 9, 234, false, 'IC');
    if (pages > 1) put(`Page ${p + 1} of ${pages}`, 34, 811 + 8, 7, 100, false, 'Page');

    if (skip) {
      // baseline on every page: value on top, its date small underneath
      const x = COL_X[0] + 1, w = COL_X[1] - COL_X[0] - 2;
      put('BASELINE', x, ROW_TOP[0] + 8.9, 7, w, true, 'Baseline');
      SERIAL_ROWS.forEach(([key, label], r) => {
        const b = base[key];
        if (!b) return;
        const top = ROW_TOP[3 + r];
        put(b.v, x, top + 5.4, 6, w, 'line', label + ' baseline');
        put(b.d, x, top + 10.9, 4.5, w, 'line', label + ' baseline date');
      });
    }
    cols.slice(p * per, (p + 1) * per).forEach((c, j) => {
      const i = j + skip;
      const x = COL_X[i] + 1, w = COL_X[i + 1] - COL_X[i] - 2;
      put(c.date, x, ROW_TOP[0] + 8.9, 7, w, true, 'Date');
      put(c.time, x, ROW_TOP[2] + 8.9, 7, w, true, 'Time');
      const cells = c.cells || {};
      SERIAL_ROWS.forEach(([key, label], r) => put(cells[key], x, ROW_TOP[3 + r] + 8.9, 7, w, true, label));
    });
  }

  const finalBytes = await pdfDoc.save();
  const blob = new Blob([finalBytes], { type: 'application/pdf' });
  return { blob, url: URL.createObjectURL(blob), pdfBytes: finalBytes, warnings };
}
