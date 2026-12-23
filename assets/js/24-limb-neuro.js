/* =======================================================
   LIMB NEUROLOGY (upper and lower limbs, right and left)
   One template field per limb pair (customInput "limb-neuro"). The scores live in one
   text box as JSON, {"power.R":"3"}, so saving, Undo and My patients treat it like
   any other field. A blank box means "not recorded" and is never written as normal.
   ======================================================= */
const LN_SIGN = ['Absent', 'Present', 'NT'];
const LN_WORDS = { NT: 'not tested', Down: 'downgoing', Up: 'upgoing' };
const LN_SIDES = [['R', 'Right'], ['L', 'Left']];

// One score per limb for each group, in the order of the page and the note.
// "normal" gives the group its Normal button; signs and sensation have none, so each is a deliberate tap.
const LN_POWER = { key: 'power', name: 'Power', options: ['0', '1', '2', '3', '4', '5', 'NT'], normal: '5', unit: '/5' };
const LN_TONE = { key: 'tone', name: 'Tone', options: ['Normal', 'Increased', 'Decreased', 'NT'], normal: 'Normal' };
const LN_REFLEX = { key: 'reflex', name: 'Reflexes', options: ['0', '1+', '2+', '3+', '4+', 'NT'], normal: '2+' };
const LN_SENSE = { key: 'sense', name: 'Sensation', options: ['Normal', 'Reduced', 'Absent', 'NT'], area: true };
const LIMB_NEURO = {
  neuroUpperLimb: {
    title: 'Upper limbs',
    areaHint: 'below elbow, C6',
    groups: [LN_POWER, LN_TONE, LN_REFLEX, { key: 'drift', name: 'Pronator drift', options: LN_SIGN }, LN_SENSE]
  },
  neuroLowerLimb: {
    title: 'Lower limbs',
    areaHint: 'below knee, L5',
    groups: [LN_POWER, LN_TONE, LN_REFLEX,
      { key: 'plantar', name: 'Plantars', options: ['Down', 'Up', 'Equivocal', 'NT'], normal: 'Down' },
      { key: 'clonus', name: 'Clonus', options: LN_SIGN }, LN_SENSE]
  }
};
const LIMB_NEURO_IDS = Object.keys(LIMB_NEURO);

// Only scores the page offers are kept, whatever the saved text holds.
function limbNeuroState(id, text) {
  let saved = {};
  try { saved = JSON.parse(text || '{}') || {}; } catch (e) {}
  const state = {};
  LIMB_NEURO[id].groups.forEach(g => LN_SIDES.forEach(([side]) => {
    const v = saved[`${g.key}.${side}`];
    if (g.options.includes(v)) state[`${g.key}.${side}`] = v;
  }));
  return state;
}

// The note's lines for one limb pair: right before left, nothing for a blank box.
function limbNeuroNote(id, state, { R = '', L = '', reason = '' } = {}) {
  const area = { R: R.trim(), L: L.trim() };
  const lines = [];
  LIMB_NEURO[id].groups.forEach(g => {
    const [r, l] = LN_SIDES.map(([side]) => {
      const v = state[`${g.key}.${side}`];
      const word = v && (LN_WORDS[v] || v.toLowerCase() + (g.unit || ''));
      return [word, g.area && area[side] && `(${area[side]})`].filter(Boolean).join(' ');
    });
    if (!r && !l) return;
    lines.push(`${g.name}: ${r === l ? `${r} both sides` : [r && `R ${r}`, l && `L ${l}`].filter(Boolean).join(', ')}`);
  });
  if (reason.trim()) lines.push(`Reason not tested: ${reason.trim()}`);
  return lines.length ? [`${LIMB_NEURO[id].title}:`, ...lines] : [];
}

function limbNeuroLines(id) {
  const val = suffix => document.getElementById(id + suffix)?.value || '';
  return limbNeuroNote(id, limbNeuroState(id, val('')), { R: val('AreaR'), L: val('AreaL'), reason: val('Reason') });
}

function clearLimbNeuro(id) {
  ['AreaR', 'AreaL', 'Reason', ''].forEach(suffix => { const el = document.getElementById(id + suffix); if (el) el.value = ''; });
  document.getElementById(id)?._resetGCS();
}

function renderLimbNeuroField(container, field) {
  const cfg = LIMB_NEURO[field.id];
  if (!cfg) return;
  const make = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  };
  const textBox = (id, label, placeholder) => {
    const input = make('input');
    input.type = 'text';
    input.id = id;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = placeholder;
    input.setAttribute('aria-label', `${cfg.title}: ${label}`);
    input.dataset.skipExport = 'true';   // the card summary already has it, in the scores' text
    return input;
  };

  const box = make('details', 'ln-box');
  const summary = make('summary', '', field.label);
  const count = make('span', 'vital-slider-readout');
  summary.append(count);
  box.append(summary, make('p', 'ln-hint', 'NT = not tested. Not written into trauma notes.'));

  const store = make('input');
  store.type = 'text';
  store.id = field.id;
  store.style.display = 'none';
  const read = () => limbNeuroState(field.id, store.value);
  const write = state => {
    store.value = Object.keys(state).length ? JSON.stringify(state) : '';
    store.dispatchEvent(new Event('input', { bubbles: true }));
  };

  cfg.groups.forEach(g => {
    const group = make('div', 'ln-group');
    const keys = LN_SIDES.map(([side]) => `${g.key}.${side}`);
    const head = make('div', 'ln-head');
    head.append(make('span', '', g.name));
    if (g.normal) {
      const normal = make('button', 'ln-normal', 'Normal');
      normal.type = 'button';
      normal.title = 'Fills the blank boxes as normal. Press again to clear them.';
      normal.setAttribute('aria-label', `${cfg.title} ${g.name}: fill blank boxes as normal`);
      normal.onclick = () => {
        const state = read();
        const allNormal = keys.every(k => state[k] === g.normal);
        keys.forEach(k => { if (allNormal) delete state[k]; else state[k] = state[k] || g.normal; });
        write(state);
      };
      head.append(normal);
    }
    group.append(head);

    const row = make('div', 'ln-row');
    LN_SIDES.forEach(([side, sideName]) => {
      const cell = make('div', 'gcs-row');
      const buttons = make('div', 'gcs-btn-group');
      buttons.setAttribute('role', 'group');
      buttons.setAttribute('aria-label', `${g.name}, ${sideName.toLowerCase()}`);
      g.options.forEach(option => {
        const btn = make('button', 'gcs-btn', option);
        btn.type = 'button';
        btn.dataset.key = `${g.key}.${side}`;
        btn.dataset.val = option;
        btn.onclick = () => {
          const state = read();
          if (state[btn.dataset.key] === option) delete state[btn.dataset.key];
          else state[btn.dataset.key] = option;
          write(state);
        };
        buttons.append(btn);
      });
      cell.append(make('div', 'gcs-cat-badge', side), buttons);
      row.append(cell);
    });
    group.append(row);
    if (g.area) {
      const row = make('div', 'ln-row');
      LN_SIDES.forEach(([side, sideName]) => row.append(textBox(`${field.id}Area${side}`, `${sideName.toLowerCase()} sensation area`, `${sideName}: area, e.g. ${cfg.areaHint}`)));
      group.append(row);
    }
    box.append(group);
  });
  // The scores come last, so a section Clear repaints once every box above is empty.
  box.append(textBox(`${field.id}Reason`, 'reason not tested', 'Reason not tested, e.g. weakness, pain, sedated'), store);

  const paint = () => {
    const state = read();
    box.querySelectorAll('.gcs-btn').forEach(btn => {
      const on = state[btn.dataset.key] === btn.dataset.val;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    const filled = Object.keys(state).length;
    count.textContent = filled ? `${filled} filled` : '—';
    count.classList.toggle('is-active', !!filled);
    store.dataset.summary = limbNeuroLines(field.id).join('; ').replace(':;', ':');
  };
  box.addEventListener('input', paint);
  box.addEventListener('change', paint);
  store._resetGCS = paint;   // called by the section's Clear
  container.append(box);
  paint();
}
