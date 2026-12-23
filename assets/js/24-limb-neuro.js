/* =======================================================
   LIMB NEUROLOGY (upper and lower limbs, right and left)
   One template field per limb pair (customInput "limb-neuro"). The scores live in one
   text box as JSON, {"hipFlex.R":"3"}, so saving, Undo and My patients treat it like
   any other field. A blank box means "not recorded" and is never written as normal.
   ======================================================= */
const LN_POWER = ['0', '1', '2', '3', '4', '5', 'NT'];
const LN_REFLEX = ['0', '1+', '2+', '3+', '4+', 'NT'];
const LN_TONE = ['Normal', 'Increased', 'Decreased', 'NT'];
const LN_SIGN = ['Absent', 'Present', 'NT'];
const LN_COORD = ['Normal', 'Abnormal', 'NT'];
const LN_SENSE = ['Normal', 'Reduced', 'Absent', 'NT'];
const LN_WORDS = { NT: 'not tested', Down: 'downgoing', Up: 'upgoing' };
const LN_SIDES = [['R', 'Right'], ['L', 'Left']];

// rows: [key, label on the page, words in the note]. For power the note words are [joint, movement].
// "normal" gives the group its Normal button; signs and sensation have none, so each is a deliberate tap.
const LIMB_NEURO = {
  neuroUpperLimb: {
    title: 'Upper limbs',
    areaHint: 'below elbow, C6',
    groups: [
      { name: 'Tone', options: LN_TONE, normal: 'Normal', rows: [['tone', 'Tone', 'Tone']] },
      { name: 'Power', options: LN_POWER, normal: '5', rows: [
        ['shAbd', 'Shoulder abduction', ['shoulder', 'abd']],
        ['elFlex', 'Elbow flexion', ['elbow', 'flex']],
        ['elExt', 'Elbow extension', ['elbow', 'ext']],
        ['wrExt', 'Wrist extension', ['wrist', 'ext']],
        ['grip', 'Finger flexion (grip)', ['grip', '']],
        ['fiAbd', 'Finger abduction', ['finger', 'abd']]
      ] },
      { name: 'Reflexes', options: LN_REFLEX, normal: '2+', rows: [
        ['biceps', 'Biceps', 'biceps'], ['triceps', 'Triceps', 'triceps'], ['supinator', 'Supinator', 'supinator']
      ] },
      { name: 'Coordination', options: LN_COORD, normal: 'Normal', rows: [
        ['fingerNose', 'Finger-nose', 'Finger-nose'], ['rapidAlt', 'Rapid alternating movements', 'Rapid alternating movements']
      ] },
      { name: 'Pronator drift', options: LN_SIGN, rows: [['drift', 'Pronator drift', 'Pronator drift']] },
      { name: 'Sensation', options: LN_SENSE, area: true, rows: [['sense', 'Sensation', 'Sensation']] }
    ]
  },
  neuroLowerLimb: {
    title: 'Lower limbs',
    areaHint: 'below knee, L5',
    groups: [
      { name: 'Tone', options: LN_TONE, normal: 'Normal', rows: [['tone', 'Tone', 'Tone']] },
      { name: 'Power', options: LN_POWER, normal: '5', rows: [
        ['hipFlex', 'Hip flexion', ['hip', 'flex']],
        ['hipExt', 'Hip extension', ['hip', 'ext']],
        ['hipAdd', 'Hip adduction', ['hip', 'add']],
        ['hipAbd', 'Hip abduction', ['hip', 'abd']],
        ['knFlex', 'Knee flexion', ['knee', 'flex']],
        ['knExt', 'Knee extension', ['knee', 'ext']],
        ['anPF', 'Ankle plantarflexion', ['ankle', 'PF']],
        ['anDF', 'Ankle dorsiflexion', ['ankle', 'DF']],
        ['toeExt', 'Big toe extension', ['big toe', 'ext']]
      ] },
      { name: 'Reflexes', options: LN_REFLEX, normal: '2+', rows: [['knee', 'Knee', 'knee'], ['ankle', 'Ankle', 'ankle']] },
      { name: 'Plantars', options: ['Down', 'Up', 'Equivocal', 'NT'], normal: 'Down', rows: [['plantar', 'Plantars', 'Plantars']] },
      { name: 'Coordination', options: LN_COORD, normal: 'Normal', rows: [
        ['footTap', 'Foot tap', 'Foot tap'], ['heelShin', 'Heel-shin', 'Heel-shin']
      ] },
      { name: 'Clonus', options: LN_SIGN, rows: [['clonus', 'Clonus', 'Clonus']] },
      { name: 'Sensation', options: LN_SENSE, area: true, rows: [['sense', 'Sensation', 'Sensation']] }
    ]
  }
};

const LIMB_NEURO_IDS = Object.keys(LIMB_NEURO);

// Only scores the page offers are kept, whatever the saved text holds.
function limbNeuroState(id, text) {
  let saved = {};
  try { saved = JSON.parse(text || '{}') || {}; } catch (e) {}
  const state = {};
  LIMB_NEURO[id].groups.forEach(g => g.rows.forEach(([key]) => LN_SIDES.forEach(([side]) => {
    const v = saved[`${key}.${side}`];
    if (g.options.includes(v)) state[`${key}.${side}`] = v;
  })));
  return state;
}

const lnWord = v => LN_WORDS[v] || v.toLowerCase();

function lnPowerLines(rows, state) {
  const sides = LN_SIDES.map(([side]) => {
    const scored = rows.filter(([key]) => state[`${key}.${side}`]);
    const full = scored.length === rows.length && scored.every(([key]) => state[`${key}.${side}`] === '5');
    const joints = new Map();
    scored.forEach(([key, , [joint, move]]) => {
      const text = `${move} ${lnWord(state[`${key}.${side}`])}`.trim();
      joints.set(joint, (joints.get(joint) || []).concat(text));
    });
    return { side, full, text: Array.from(joints, ([joint, moves]) => `${joint} ${moves.join(', ')}`).join('; ') };
  });
  const all = `5/5 in all ${rows.length} groups`;
  if (sides.every(s => s.full)) return [`Power: ${all} both sides`];
  return sides.filter(s => s.text).map(s => (s.full ? `Power ${s.side}: ${all}` : `Power ${s.side} (/5): ${s.text}`));
}

// The note's lines for one limb pair: right before left, nothing for a blank box.
function limbNeuroNote(id, state, { R = '', L = '', reason = '' } = {}) {
  const area = { R: R.trim(), L: L.trim() };
  const lines = [];
  LIMB_NEURO[id].groups.forEach(g => {
    if (g.name === 'Power') { lines.push(...lnPowerLines(g.rows, state)); return; }
    const found = g.rows.map(([key, , words]) => {
      const [r, l] = LN_SIDES.map(([side]) => {
        const v = state[`${key}.${side}`];
        return [v ? lnWord(v) : '', g.area && area[side] ? `(${area[side]})` : ''].filter(Boolean).join(' ');
      });
      if (!r && !l) return null;
      const value = r === l && g.name !== 'Reflexes' ? `${r} both sides` : [r && `R ${r}`, l && `L ${l}`].filter(Boolean).join(', ');
      return [words, value];
    }).filter(Boolean);
    if (g.name === 'Reflexes') {
      if (found.length) lines.push(`Reflexes: ${found.map(f => f.join(' ')).join('; ')}`);
    } else found.forEach(f => lines.push(f.join(': ')));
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
    const keys = g.rows.flatMap(([key]) => LN_SIDES.map(([side]) => `${key}.${side}`));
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

    g.rows.forEach(([key, label]) => {
      const row = make('div', 'ln-row');
      if (g.rows.length > 1) row.append(make('div', 'ln-label', label));
      LN_SIDES.forEach(([side, sideName]) => {
        const cell = make('div', 'gcs-row');
        const buttons = make('div', 'gcs-btn-group');
        buttons.setAttribute('role', 'group');
        buttons.setAttribute('aria-label', `${label}, ${sideName.toLowerCase()}`);
        g.options.forEach(option => {
          const btn = make('button', 'gcs-btn', option);
          btn.type = 'button';
          btn.dataset.key = `${key}.${side}`;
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
    });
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
