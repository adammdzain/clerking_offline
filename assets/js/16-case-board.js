/* =======================================================
   CASE BOARD (card summaries, note sheet, layout motion)
   Reads the app's fields and note; never writes to them.
   ======================================================= */
const CB_REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');
const CB_VITALS = { vitalBP: 'BP', vitalHR: 'HR', vitalRR: 'RR', vitalTemp: 'Temp', vitalSpO2: 'SpO2' };
const CB_STATUS_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle class="ring" cx="8" cy="8" r="6.5"/><circle class="dot" cx="8" cy="8" r="3"/><path class="tick" pathLength="1" d="M4.8 8.3l2.2 2.2 4.2-4.6"/></svg>';
// Section id -> its summary at the moment it was inserted into the note.
const cbInserted = new Map();

function cbAnimate(el, frames, options) {
  if (CB_REDUCED_MOTION.matches || !el || !el.animate) return null;
  return el.animate(frames, Object.assign({ duration: 220, easing: 'cubic-bezier(.2, .8, .2, 1)' }, options));
}

// Board motion is tagged so a new click can stop it without touching the page's own CSS transitions.
const CB_MOTION_ID = 'cb-board';
// One knob for the board: every tile move, resize, open and close runs for this long (ms).
const CB_BOARD_MS = 480;
// Eases in gently and settles softly, so tiles glide rather than snap.
const CB_BOARD_EASE = 'cubic-bezier(.45, 0, .2, 1)';

function cbStopBoardMotion(board) {
  board.getAnimations({ subtree: true }).forEach(a => { if (a.id === CB_MOTION_ID) a.cancel(); });
  document.querySelectorAll('.cb-ghost').forEach(g => g.remove());
}

function cbMove(el, frames, options) {
  const a = cbAnimate(el, frames, options);
  if (a) a.id = CB_MOTION_ID;
  return a;
}

// The card that closes leaves a fading shell behind the tiles, shrinking from its open size into its tile.
function cbCloseGhost(from, to) {
  if (CB_REDUCED_MOTION.matches) return;
  const ghost = document.createElement('div');
  ghost.className = 'cb-ghost';
  Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  document.body.appendChild(ghost);
  const inset = [to.top - from.top, from.right - to.right, from.bottom - to.bottom, to.left - from.left].map(v => `${Math.max(0, v)}px`).join(' ');
  const a = ghost.animate(
    [{ clipPath: 'inset(0 round 8px)', opacity: 1 }, { clipPath: `inset(${inset} round 8px)`, opacity: 0 }],
    { duration: CB_BOARD_MS, easing: CB_BOARD_EASE }
  );
  a.onfinish = a.oncancel = () => ghost.remove();
  // A tab that stops painting mid-animation must not leave the shell on the page.
  setTimeout(() => ghost.remove(), CB_BOARD_MS + 300);
}

// Wrap each flat label + chips + input run in its own box so fields can sit in columns.
// Order inside a run is untouched, so the sibling lookups in 03-clinical-notes.js still hold.
function cbGroupFields(box) {
  const startsField = el => el.tagName === 'LABEL' || el.classList.contains('vital-slider-label-row');
  const endsField = el => el.tagName === 'H4' || el.classList.contains('button-row') || el.classList.contains('ocr-zone') || el.classList.contains('grid-2') || el.classList.contains('grid-3');
  const kids = Array.from(box.children);
  if (!kids.some(startsField)) return;
  let field = null;
  kids.forEach(el => {
    if (startsField(el)) {
      field = document.createElement('div');
      field.className = 'cb-field';
      box.insertBefore(field, el);
      field.appendChild(el);
    } else if (endsField(el)) {
      field = null;
    } else if (field) {
      field.appendChild(el);
    }
  });
  box.classList.add('cb-grid');
}

function cbIsEntered(el) {
  if (el.dataset.skipExport !== undefined) return false;
  if (el.tagName === 'SELECT') {
    const option = el.options[el.selectedIndex];
    return !!option && !option.defaultSelected && !!el.value.trim();
  }
  return !!el.value.trim() && el.value !== el.defaultValue;
}

// One line of what a section holds, built only from values somebody entered.
function cbSummary(section) {
  if (section.id === 'vital-signs') {
    return Object.keys(CB_VITALS).reduce((parts, id) => {
      const el = document.getElementById(id);
      if (el && el.value.trim()) parts.push(`${CB_VITALS[id]} ${el.value.trim()}`);
      return parts;
    }, []).join(' · ');
  }
  const fields = section.querySelectorAll('input[type="text"], input[type="number"], input:not([type]), textarea, select');
  const parts = Array.from(fields).filter(cbIsEntered).map(el => el.value.trim());
  if (section.id === 'Trauma' && typeof traumaPins !== 'undefined' && traumaPins.length) {
    parts.push(`${traumaPins.length} injury ${traumaPins.length === 1 ? 'pin' : 'pins'}`);
  }
  if (section.id === 'examinations') {
    const findings = document.getElementById('examFindingCountLabel');
    if (findings && !/^0\b/.test(findings.textContent.trim())) parts.push(findings.textContent.trim());
  }
  return parts.join(' · ');
}

function cbPatientLine() {
  const parts = ['patientName', 'patientAge', 'patientGender', 'patientHospitalID'].map(id => {
    const el = document.getElementById(id);
    return el ? el.value.trim() : '';
  }).filter(Boolean);
  return parts.join(' · ') || 'No patient entered';
}

function cbNoteStatus(text) {
  const headings = text.split('\n').filter(l => l.trim() && !/^\s/.test(l) && !l.startsWith('---'));
  if (!text.trim()) return 'Empty';
  if (!headings.length) return 'Has text';
  const last = headings[headings.length - 1].replace(/:$/, '');
  return `${headings.length} ${headings.length === 1 ? 'section' : 'sections'} · last: ${last}`;
}

function cbRefresh() {
  const note = document.getElementById('docArea').value;
  if (!note.trim()) cbInserted.clear();
  document.querySelectorAll('#main-sections .main-section').forEach(section => {
    const summary = cbSummary(section);
    const line = section.querySelector('.cb-summary');
    const status = section.querySelector('.cb-status');
    const done = cbInserted.has(section.id) && cbInserted.get(section.id) === summary;
    line.textContent = summary || 'Nothing entered';
    line.classList.toggle('has-data', !!summary);
    status.classList.toggle('is-done', done);
    status.classList.toggle('is-draft', !done && !!summary);
    const word = done ? 'In note' : summary ? 'Not inserted' : 'Empty';
    status.querySelector('.cb-status-text').textContent = word;
    status.setAttribute('aria-label', done ? 'In note' : summary ? 'Not inserted yet' : 'Nothing entered');
  });
  const patient = cbPatientLine();
  document.getElementById('cbPatient').textContent = patient;
  const strip = document.getElementById('cbPatientStripText');
  if (strip) {   // phone: hospital ID first, then name: a long name gets cut, the ID never does
    const v = (id) => (document.getElementById(id)?.value || '').trim();
    strip.textContent = [v('patientHospitalID'), v('patientName'), v('patientAge'), v('patientGender')].filter(Boolean).join(' · ') || 'No patient entered';
    strip.classList.toggle('is-empty', patient === 'No patient entered');
    strip.title = strip.textContent;
  }
  document.getElementById('noteStatus').textContent = cbNoteStatus(note);
  cbGuideRefresh(!note.trim() && patient === 'No patient entered' &&
    !Array.from(document.querySelectorAll('#main-sections .cb-summary')).some(l => l.classList.contains('has-data')));
}

// ---------- Getting-started card: only on an empty board, until "Hide tips" ----------
const CB_GUIDE_OFF = 'ed_doc_guide_off';
function cbGuideRefresh(empty) {
  const guide = document.getElementById('cbGuide');
  if (!guide) return;
  let off = false;
  try { off = localStorage.getItem(CB_GUIDE_OFF) === '1'; } catch (e) {}
  guide.hidden = off || !empty;
}

function cbGuideGo(what) {
  const card = document.getElementById('patient-demographic');
  const button = card && card.querySelector('.main-collapsible');
  if (button && button.getAttribute('aria-expanded') !== 'true') button.click();
  if (what === 'ehis') { document.getElementById('btnEhisPaste')?.click(); return; }
  setTimeout(() => {
    card?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    document.getElementById('patientName')?.focus({ preventScroll: true });
  }, 250);
}

function cbGuideHide() {
  try { localStorage.setItem(CB_GUIDE_OFF, '1'); } catch (e) {}
  document.getElementById('cbGuide').hidden = true;
  showToast('Tips hidden on this device', 2500);
}

// "Get from eHIS" works only on a Windows work PC with the PC helper: not offered elsewhere
if (typeof document !== 'undefined' && !/Windows/.test(navigator.userAgent)) {
  document.addEventListener('DOMContentLoaded', () => document.querySelectorAll('.cb-guide-win').forEach(el => { el.hidden = true; el.style.display = 'none'; }));
}

// Cards keep their order: an open card takes its own full row, so it never lets later tiles jump above it.
// The last closed tile before each open card (and at the end) stretches over the cells left in its row.
function cbFitBoard() {
  const board = document.getElementById('main-sections');
  const cards = Array.from(board.querySelectorAll('.main-section'));
  // Clear first: a leftover span adds an implicit column that would be counted below.
  cards.forEach(c => { c.style.gridColumn = ''; });
  const columns = getComputedStyle(board).gridTemplateColumns.split(' ').length;
  if (columns < 2) return;
  let run = [];
  const close = () => {
    if (run.length) run[run.length - 1].style.gridColumn = `span ${columns - (run.length - 1) % columns}`;
    run = [];
  };
  cards.forEach(c => (c.classList.contains('is-expanded') ? close() : run.push(c)));
  close();
}

function cbInitBoardMotion() {
  const board = document.getElementById('main-sections');
  let before = null;
  let wasOpen = null;
  // Capture runs before the accordion handler in 01-core.js; bubble runs after it.
  // Rects are read while any earlier motion is still running, so a quick second click starts from where cards are seen.
  board.addEventListener('click', e => {
    if (!e.target.closest('.main-collapsible')) return;
    const cards = Array.from(board.querySelectorAll('.main-section'));
    before = new Map(cards.map(c => [c, c.getBoundingClientRect()]));
    wasOpen = new Set(cards.filter(c => c.classList.contains('is-expanded')));
  }, true);
  board.addEventListener('click', e => {
    const button = e.target.closest('.main-collapsible');
    if (!button || !before) return;
    const opened = button.closest('.main-section');
    const first = before;
    const open = wasOpen;
    before = wasOpen = null;
    cbStopBoardMotion(board);
    cbFitBoard();
    // Scroll first and fold the jump into the glide below, so the screen makes one movement, not two.
    if (opened.classList.contains('is-expanded')) cbRevealCard(opened);
    first.forEach((a, card) => {
      const b = card.getBoundingClientRect();
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      const isOpen = card.classList.contains('is-expanded');
      if (card === opened && isOpen) {
        const clip = `inset(0 ${Math.max(0, b.width - a.width)}px ${Math.max(0, b.height - a.height)}px 0 round 8px)`;
        cbMove(card, [{ transform: `translate(${dx}px, ${dy}px)`, clipPath: clip }, { transform: 'none', clipPath: 'inset(0 0 0 0 round 8px)' }], { duration: CB_BOARD_MS, easing: CB_BOARD_EASE });
        cbMove(card.querySelector('.main-content'), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: CB_BOARD_MS * 0.7, delay: CB_BOARD_MS * 0.3, easing: 'ease-out', fill: 'backwards' });
      } else {
        // A tile that changes width (stretching to fill its row, or giving that room back) grows or shrinks as it moves.
        const resized = Math.abs(a.width - b.width) > 1;
        if (dx || dy || resized) {
          const from = { transform: `translate(${dx}px, ${dy}px)` };
          const to = { transform: 'none' };
          if (resized) { from.width = `${a.width}px`; to.width = `${b.width}px`; }
          cbMove(card, [from, to], { duration: CB_BOARD_MS, easing: CB_BOARD_EASE });
        }
      }
      if (open.has(card) && !isOpen) {
        cbCloseGhost(a, b);
        // The tile's summary and status come back once it has settled, rather than popping in mid-glide.
        card.querySelectorAll('.cb-summary, .cb-status').forEach(el => {
          cbMove(el, [{ opacity: 0 }, { opacity: 1 }], { duration: CB_BOARD_MS * 0.4, delay: CB_BOARD_MS * 0.6, easing: 'ease-out', fill: 'backwards' });
        });
      }
    });
  });
}

function cbRevealCard(card) {
  const header = document.querySelector('body > header');
  const offset = (getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0) + 12;
  const top = card.getBoundingClientRect().top;
  if (top >= offset && top <= window.innerHeight * 0.5) return;
  window.scrollTo({ top: window.scrollY + top - offset, behavior: 'instant' });
}

// Segmented pill tabs inside a card: the highlight slides to the new tab and the panel it shows fades in.
const CB_PILL_PANELS = {
  'trauma-nav-tabs': '#traumaLeftCol, #traumaRightCol',
  'exam-system-tabs': '#examExperimentWrap .exam-map-columns',
  'exam-format-toggle': '#examQuickCard, #examExperimentWrap',
};

function cbInitPillTabs() {
  let from = null;
  document.addEventListener('click', e => {
    const btn = e.target.closest('.trauma-tab-btn');
    if (!btn || !btn.parentElement) return;
    const list = btn.parentElement;
    const moving = list.querySelector(':scope > .cb-pill');
    const active = list.querySelector(':scope > .trauma-tab-btn.active');
    from = { list, active, rect: (moving || active || btn).getBoundingClientRect() };
  }, true);
  // Registered after 00-events.js, so this runs once the tab's own handler has switched it.
  document.addEventListener('click', e => {
    const btn = e.target.closest('.trauma-tab-btn');
    const start = from;
    from = null;
    if (!btn || !start || start.list !== btn.parentElement || CB_REDUCED_MOTION.matches) return;
    const list = start.list;
    const next = list.querySelector(':scope > .trauma-tab-btn.active');
    if (!next || next === start.active) return;

    list.querySelectorAll(':scope > .cb-pill').forEach(p => p.remove());
    const box = list.getBoundingClientRect();
    const to = next.getBoundingClientRect();
    const place = r => ({ left: `${r.left - box.left + list.scrollLeft - list.clientLeft}px`, top: `${r.top - box.top - list.clientTop}px`, width: `${r.width}px`, height: `${r.height}px` });
    const pill = document.createElement('span');
    pill.className = 'cb-pill';
    pill.setAttribute('aria-hidden', 'true');
    Object.assign(pill.style, place(to));
    list.prepend(pill);
    list.classList.add('cb-pill-moving');
    const a = pill.animate([place(start.rect), place(to)], { duration: 240, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    a.onfinish = a.oncancel = () => {
      pill.remove();
      if (!list.querySelector(':scope > .cb-pill')) list.classList.remove('cb-pill-moving');
    };

    const panels = Object.keys(CB_PILL_PANELS).find(cls => list.classList.contains(cls));
    if (!panels) return;
    // Opacity only: the exam map measures its own position while it settles, so nothing here may move it.
    document.querySelectorAll(CB_PILL_PANELS[panels]).forEach(el => {
      if (el.offsetParent !== null) el.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    });
  });
}

// On wide screens the note is docked beside the board and always open (see the CSS of the same width).
const CB_DOCKED = window.matchMedia('screen and (min-width: 1181px)');

function setNoteSheet(open) {
  if (CB_DOCKED.matches) open = true;
  document.body.classList.toggle('note-open', open);
  document.getElementById('noteToggle').setAttribute('aria-expanded', String(open));
}

function toggleNoteSheet() {
  setNoteSheet(!document.body.classList.contains('note-open'));
}

function cbInitNoteDock() {
  const header = document.querySelector('body > header');
  const track = () => document.documentElement.style.setProperty('--header-h', `${header.offsetHeight}px`);
  track();
  new ResizeObserver(track).observe(header);
  setNoteSheet(CB_DOCKED.matches);
  CB_DOCKED.addEventListener('change', () => setNoteSheet(CB_DOCKED.matches));
}

function cbInitNoteSheet() {
  const sheet = document.querySelector('.output-container');
  const header = document.getElementById('docHeaderRow');

  // The closed sheet stays reachable: tabbing into its contents opens it.
  sheet.addEventListener('focusin', e => {
    if (!header.contains(e.target)) setNoteSheet(true);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || CB_DOCKED.matches || !document.body.classList.contains('note-open')) return;
    if (document.querySelector('.modal-backdrop.active, .forms-menu.open')) return;
    setNoteSheet(false);
    document.getElementById('noteToggle').focus();
  });
  // Dictation types into the note, so the note has to be on screen while it runs.
  new MutationObserver(() => {
    if (document.getElementById('dictateBtn').classList.contains('recording')) setNoteSheet(true);
  }).observe(document.getElementById('dictateBtn'), { attributes: true, attributeFilter: ['class'] });

  // Inserting grows the note: mark the section and nudge the sheet so the change is seen.
  document.addEventListener('click', e => {
    const section = e.target.closest('#main-sections .main-section');
    if (!section) return;
    const area = document.getElementById('docArea');
    const beforeNote = area.value;
    setTimeout(() => {
      if (area.value !== beforeNote) {
        cbInserted.set(section.id, cbSummary(section));
        cbAnimate(header, [{ transform: 'translateY(0)' }, { transform: 'translateY(-5px)' }, { transform: 'translateY(0)' }], { duration: 260 });
      }
      cbRefresh();
    }, 0);
  }, true);

  // Replaces the textarea's own drag handle: drag the sheet's top edge, or use the arrow keys.
  const grip = document.getElementById('noteGrip');
  const setHeight = h => {
    const height = Math.round(Math.min(window.innerHeight - 72, Math.max(200, h)));
    document.documentElement.style.setProperty('--sheet-h', `${height}px`);
  };
  grip.addEventListener('pointerdown', e => {
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add('cb-dragging');
  });
  grip.addEventListener('pointermove', e => {
    if (grip.hasPointerCapture(e.pointerId)) setHeight(window.innerHeight - e.clientY);
  });
  grip.addEventListener('pointerup', () => document.body.classList.remove('cb-dragging'));
  grip.addEventListener('pointercancel', () => document.body.classList.remove('cb-dragging'));
  grip.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    setHeight(sheet.offsetHeight + (e.key === 'ArrowUp' ? 40 : -40));
  });
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.main-collapsible').forEach(button => {
    const status = document.createElement('span');
    status.className = 'cb-status';
    status.setAttribute('role', 'img');
    status.innerHTML = `${CB_STATUS_ICON}<span class="cb-status-text" aria-hidden="true"></span>`;
    const summary = document.createElement('span');
    summary.className = 'cb-summary';
    button.insertBefore(status, button.querySelector('.arrow'));
    button.appendChild(summary);
  });
  document.querySelectorAll('#patient-demographic .main-content, #medical-history .main-content, #main-sections .content').forEach(cbGroupFields);

  cbInitBoardMotion();
  cbInitPillTabs();
  cbInitNoteSheet();
  cbInitNoteDock();
  cbFitBoard();
  cbRefresh();

  ['input', 'change', 'click'].forEach(type => {
    let timer = null;
    document.addEventListener(type, () => {
      clearTimeout(timer);
      // Longer than clearSection's 150ms delay, so cleared cards update too.
      timer = setTimeout(cbRefresh, 200);
    });
  });
  // OCR, dictation and the template renderers fill fields without firing events.
  setInterval(() => { if (!document.hidden) cbRefresh(); }, 1500);
  new ResizeObserver(cbFitBoard).observe(document.getElementById('main-sections'));
});
