// Logging a session by hand after the event, and opening a past one. Split out of app-runner.js on 2026-12-28, unchanged.

// ─── LOG SESSION ──────────────────────────────────────────────────────────────
// _logBlocks: [{name, type, defaultSets, defaultReps, defaultWeight, sets:[{reps,weight,duration,distance,effort}]}]
window._logBlocks = []

function flushLogState() {
  window._logBlocks.forEach((block, bi) => {
    const orm = document.getElementById(`ls-orm-${bi}`)
    if (orm) block.oneRM = weightFromInput(orm) ?? ''
    block.sets.forEach((set, si) => {
      const g = (id) => document.getElementById(id)?.value ?? ''
      if (block.type === 'cardio') {
        set.duration = g(`ls-dur-${bi}-${si}`)
        set.distanceM = distanceFromPref(g(`ls-dist-${bi}-${si}`)) ?? ''   // METRES (2026-07-22) — see _cardioDistanceM
        set.calories  = g(`ls-cal-${bi}-${si}`)   // 2026-12-05
      } else {
        set.repsMin = g(`ls-rmin-${bi}-${si}`)
        set.repsMax = g(`ls-rmax-${bi}-${si}`) || set.repsMin
        set.weight  = weightFromInput(document.getElementById(`ls-weight-${bi}-${si}`)) ?? ''
        set.pctMin  = g(`ls-pmin-${bi}-${si}`)
        set.pctMax  = g(`ls-pmax-${bi}-${si}`)
        set.effort  = g(`ls-effort-${bi}-${si}`)
        set.rest    = g(`ls-rest-${bi}-${si}`)
      }
    })
  })
}

function _calcWeightFromPct(oneRM, pct) {
  if (!oneRM || !pct) return ''
  // Rounded DOWN (not to nearest) to the nearest 2.5kg -- an exact %1RM figure like 71.25kg
  // isn't loadable on a real bar, and rounding up would ask for more than the prescribed %.
  const rounded = Math.floor(parseFloat(oneRM) * parseFloat(pct) / 100 / 2.5) * 2.5
  return rounded % 1 === 0 ? String(rounded) : rounded.toFixed(1)
}

// Epley formula — estimates 1RM from a sub-max weight x reps performance
function showRunnerOneRMSheet(exIdx) {
  const ex = _runner.exercises[exIdx]
  const existing = document.getElementById('modal-runner-1rm')
  if (existing) existing.remove()
  const overlay = document.createElement('div')
  overlay.id = 'modal-runner-1rm'
  overlay.className = 'modal-overlay'
  // Opens while the runner (z-index:300) is still up — needs to sit above it, same fix as showExercisePicker.
  overlay.style.zIndex = '1000'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">${escapeHtml(ex.name)} — set your 1RM</h2>
        <button class="modal-close" onclick="document.getElementById('modal-runner-1rm').remove()">Close</button>
      </div>
      <div style="display:flex;gap:6px;margin-bottom:14px">
        <button id="rorm-mode-direct" onclick="_setOneRMQuickEntryMode('rorm','direct')" class="btn-primary" style="flex:1;font-size:var(--text-md, 12px);padding:8px">I know it (${window._unitPrefs.weight})</button>
        <button id="rorm-mode-epley" onclick="_setOneRMQuickEntryMode('rorm','epley')" class="btn-secondary" style="flex:1;font-size:var(--text-md, 12px);padding:8px">Estimate from a set</button>
      </div>
      <div id="rorm-direct-fields">
        <div class="field">
          <label class="field-label">1RM (${window._unitPrefs.weight})</label>
          <input class="field-input" id="rorm-weight" type="number" step="0.5" inputmode="decimal" placeholder="e.g. 120">
        </div>
      </div>
      <div id="rorm-epley-fields" style="display:none">
        <div class="field">
          <label class="field-label">Weight lifted (${window._unitPrefs.weight})</label>
          <input class="field-input" id="rorm-est-weight" type="number" step="0.5" inputmode="decimal" oninput="_updateOneRMQuickEntryPreview('rorm')">
        </div>
        <div class="field">
          <label class="field-label">Reps</label>
          <input class="field-input" id="rorm-est-reps" type="number" inputmode="numeric" oninput="_updateOneRMQuickEntryPreview('rorm')">
        </div>
        <p id="rorm-epley-preview" style="font-size:var(--text-md, 12px);color:var(--text-muted)"></p>
      </div>
      <p class="modal-error" id="rorm-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="document.getElementById('modal-runner-1rm').remove()">Cancel</button>
        <button class="btn-primary" onclick="saveRunnerOneRM(${Number(exIdx)})">Save & recalculate</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

async function saveRunnerOneRM(exIdx) {
  const ex = _runner.exercises[exIdx]
  const errEl = document.getElementById('rorm-error')
  const oneRM = _readOneRMQuickEntry('rorm')
  if (!oneRM) { errEl.textContent = 'Enter a valid value'; return }
  if (!(await _verifyClientAccess('saveRunnerOneRM', _runner.clientId))) { errEl.textContent = _refusal('Save failed — permission denied.'); return }

  const { error } = await dbq('saveRunnerOneRM', db.from('client_1rms').insert({
    client_id: _runner.clientId, exercise_id: ex.exerciseId || null, exercise_name: ex.name,
    one_rm_kg: oneRM, recorded_at: _ymdLocal(new Date())
  }))
  if (error) { errEl.textContent = 'Save failed — try again'; return }

  ex.oneRM = oneRM
  document.getElementById('modal-runner-1rm').remove()
  renderRunner()
}

// saveRunnerOneRM: double-tap = two identical client_1rms rows. The modal .remove() runs AFTER both awaits.
guardReentry('saveRunnerOneRM')

// Two bugs lived in this function's inline handlers, both fixed 2026-07-13:
//
// 1. `oninput="block.oneRM=this.value;renderLogExercises()"` — `block` is a .map() parameter, and an
//    inline handler resolves against element -> document -> window, never the enclosing closure. So it
//    threw a ReferenceError on EVERY keystroke and the renderLogExercises() after it never ran. That is
//    why the "% 1RM will auto-fill weight" hint only appeared once you happened to touch some other
//    field (which re-rendered via flushLogState and picked the value up the back way). Now addresses
//    window._logBlocks[bi] directly.
//
// 2. Re-rendering on `oninput` rebuilds container.innerHTML and therefore DESTROYS the focused input —
//    so a two-digit %1RM could never be typed (focus vanished after the first digit). The re-render is
//    now on `onchange` (blur/Enter), which is when the derived weight preview actually needs refreshing.
// Same two buttons as the workout builder's set editor, for the same reason: repeating a set should
// cost one tap. Named rather than inlined so checks.sh can resolve the handler — see addTemplateSet.
function addLogSet (bi, mode) {
  flushLogState()
  const sets = window._logBlocks?.[bi]?.sets
  if (!sets) return
  const last = sets[sets.length - 1]
  sets.push(mode === 'copy' && last ? { ...last } : {})
  renderLogExercises()
}

function renderLogExercises() {
  const container = document.getElementById('ls-exercises')
  if (!container) return

  const isMobile = window.innerWidth < 520
  const hdr = (txt) => `<span style="font-size:var(--text-2xs, 9px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);text-align:center">${txt}</span>`
  const si_style = `class="field-input" style="padding:${isMobile?'8px 6px':'4px 5px'};font-size:${isMobile?'16px':'12px'};text-align:center;min-width:0"`

  container.innerHTML = window._logBlocks.map((block, bi) => {
    const isCardio = block.type === 'cardio'
    const isRIR = block.effortMode === 'RIR'
    const orm = parseFloat(block.oneRM) || 0

    // Mobile: Set | Reps | Weight | RPE | ×
    // Desktop: Set | RepsMin | RepsMax | Weight | PctMin | PctMax | Effort | Rest | ×
    const GRID = isCardio
      ? (isMobile ? '24px 1fr 1fr 1fr 28px' : '28px 1fr 1fr 1fr 22px')   // Duration | Distance | Calories (2026-12-05)
      : (isMobile ? '24px 1fr 1fr 56px 28px' : '28px 42px 42px 58px 42px 42px 52px 54px 22px')

    const colHeaders = isCardio ? `
      ${hdr('')}
      ${hdr('Duration')}
      ${hdr(`Distance (${window._unitPrefs.cardioDistance === 'mi' ? 'mi' : 'm'})`)}
      ${hdr('Cal')}
      <span></span>
    ` : isMobile ? `
      ${hdr('#')}
      ${hdr('Reps')}
      ${hdr(`Weight (${window._unitPrefs.weight})`)}
      ${hdr(isRIR ? 'RIR' : 'RPE')}
      <span></span>
    ` : `
      ${hdr('')}
      <div style="grid-column:span 2;display:flex;flex-direction:column;align-items:center;gap:1px">
        ${hdr('Reps')}
        <div style="display:flex;gap:3px;width:100%">
          ${hdr('min')}${hdr('max')}
        </div>
      </div>
      ${hdr(`Weight (${window._unitPrefs.weight})`)}
      <div style="grid-column:span 2;display:flex;flex-direction:column;align-items:center;gap:1px">
        ${hdr('% 1RM')}
        <div style="display:flex;gap:3px;width:100%">
          ${hdr('min')}${hdr('max')}
        </div>
      </div>
      <div style="text-align:center">
        <div style="display:flex;border-radius:var(--legacy-radius-5, 5px);border:1px solid var(--border);overflow:hidden">
          <button onclick="flushLogState();window._logBlocks[${bi}].effortMode='RPE';renderLogExercises()" style="flex:1;padding:2px 0;font-size:9px;font-weight:600;border:none;cursor:pointer;background:${!isRIR?'var(--accent)':'transparent'};color:${!isRIR?'var(--on-accent)':'var(--text-muted)'}">RPE</button>
          <button onclick="flushLogState();window._logBlocks[${bi}].effortMode='RIR';renderLogExercises()" style="flex:1;padding:2px 0;font-size:9px;font-weight:600;border:none;cursor:pointer;background:${isRIR?'var(--accent)':'transparent'};color:${isRIR?'var(--on-accent)':'var(--text-muted)'}">RIR</button>
        </div>
      </div>
      ${hdr('Rest')}
      <span></span>
    `

    const setsHtml = block.sets.map((s, si) => {
      const wFromPct = orm
        ? `<div style="font-size:var(--text-2xs, 9px);color:var(--accent);text-align:center;margin-top:1px">${_calcWeightFromPct(orm, s.pctMin) ? weightToPref(_calcWeightFromPct(orm, s.pctMin)) : ''}${s.pctMax && s.pctMax !== s.pctMin && _calcWeightFromPct(orm, s.pctMax) ? '–' + weightToPref(_calcWeightFromPct(orm, s.pctMax)) : ''}${orm && (s.pctMin || s.pctMax) ? window._unitPrefs.weight : ''}</div>`
        : ''
      const delBtn = `<button onclick="flushLogState();window._logBlocks[${bi}].sets.splice(${si},1);renderLogExercises()" style="width:${isMobile?'28px':'22px'};height:${isMobile?'36px':'22px'};border-radius:5px;border:1px solid var(--border);background:transparent;color:var(--text-muted);cursor:pointer;font-size:13px;display:flex;align-items:center;justify-content:center;padding:0">×</button>`
      return `
        <div style="display:grid;grid-template-columns:${GRID};gap:${isMobile?'5px':'3px'};align-items:center;margin-bottom:${isMobile?'6px':'3px'}">
          <span style="font-size:var(--text-sm, 11px);font-weight:600;color:var(--text-muted);text-align:center">${si + 1}</span>
          ${isCardio ? `
            <input id="ls-dur-${bi}-${si}" ${si_style} type="text" placeholder="0:00" value="${escapeHtml(String(s.duration || '0:00'))}" oninput="this.value=fmtRestInput(this.value)">
            <input id="ls-dist-${bi}-${si}" ${si_style} type="number" step="${window._unitPrefs.cardioDistance === 'mi' ? '0.01' : '1'}" inputmode="decimal" placeholder="${window._unitPrefs.cardioDistance === 'mi' ? 'mi' : 'm'}" value="${_cardioDistanceM(s) ? distanceToPref(_cardioDistanceM(s)) : ''}">
            <input id="ls-cal-${bi}-${si}" ${si_style} type="number" step="1" min="0" max="5000" inputmode="numeric" placeholder="cal" value="${escapeHtml(String(s.calories ?? ''))}">
          ` : isMobile ? `
            <input id="ls-rmin-${bi}-${si}" ${si_style} inputmode="numeric" placeholder="reps" value="${escapeHtml(String(s.repsMin || ''))}">
            <input id="ls-weight-${bi}-${si}" ${si_style} inputmode="decimal" step="0.5" placeholder="${window._unitPrefs.weight}" ${_hasNumVal(s.weight) ? weightInputAttrs(s.weight) : 'value=""'}>
            <input id="ls-effort-${bi}-${si}" ${si_style} inputmode="decimal" step="0.5" min="0" max="10" placeholder="${isRIR?'0–5':'1–10'}" value="${escapeHtml(String(s.effort || ''))}">
          ` : `
            <input id="ls-rmin-${bi}-${si}" ${si_style} type="number" placeholder="min" value="${escapeHtml(String(s.repsMin || ''))}">
            <input id="ls-rmax-${bi}-${si}" ${si_style} type="number" placeholder="max" value="${escapeHtml(String(s.repsMax || ''))}">
            <div>
              <input id="ls-weight-${bi}-${si}" ${si_style} type="number" step="0.5" placeholder="${window._unitPrefs.weight}" ${weightInputAttrs(orm && (s.pctMin||s.pctMax) ? (_calcWeightFromPct(orm,s.pctMin)||(_hasNumVal(s.weight)?s.weight:'')) : (_hasNumVal(s.weight)?s.weight:''))}>
            </div>
            <input id="ls-pmin-${bi}-${si}" ${si_style} type="number" placeholder="%" value="${escapeHtml(String(s.pctMin || ''))}" oninput="flushLogState()" onchange="renderLogExercises()">
            <div>
              <input id="ls-pmax-${bi}-${si}" ${si_style} type="number" placeholder="%" value="${escapeHtml(String(s.pctMax || ''))}" oninput="flushLogState()" onchange="renderLogExercises()">
              ${wFromPct}
            </div>
            <input id="ls-effort-${bi}-${si}" ${si_style} type="number" step="0.5" min="0" max="10" placeholder="${isRIR?'0–5':'1–10'}" value="${escapeHtml(String(s.effort || ''))}">
            <input id="ls-rest-${bi}-${si}" ${si_style} type="text" placeholder="0:00" value="${escapeHtml(String(s.rest || '0:00'))}" oninput="this.value=fmtRestInput(this.value)">
          `}
          ${delBtn}
        </div>
      `
    }).join('')

    return `
      <div style="border:1px solid var(--border);border-radius:var(--radius-md, 12px);overflow:hidden;margin-bottom:10px">
        <div style="display:flex;align-items:center;gap:8px;padding:9px 12px;background:rgba(99,102,241,.06);border-bottom:1px solid var(--border)">
          <div style="width:22px;height:22px;border-radius:50%;background:var(--accent);color:var(--on-accent);display:flex;align-items:center;justify-content:center;font-size:var(--text-sm, 11px);font-weight:600;flex-shrink:0">${escapeHtml(String.fromCharCode(65+bi))}</div>
          <input id="ls-exname-${bi}" class="field-input" style="padding:5px 8px;font-size:var(--text-xl, 16px);font-weight:500;flex:1;background:transparent;border-color:transparent" placeholder="Exercise name" value="${escapeHtml(String(block.name || ''))}" oninput="window._logBlocks[${bi}].name=this.value">
          <select id="ls-extype-${bi}" class="field-input" style="padding:5px 8px;font-size:var(--text-xl, 16px);width:100px;flex-shrink:0" onchange="flushLogState();window._logBlocks[${bi}].type=this.value;renderLogExercises()">
            <option value="strength" ${!isCardio?'selected':''}>Strength</option>
            <option value="cardio" ${isCardio?'selected':''}>Cardio</option>
          </select>
          <button onclick="flushLogState();window._logBlocks.splice(${bi},1);renderLogExercises()" style="font-size:var(--text-xl, 16px);color:var(--text-muted);background:none;border:none;cursor:pointer;padding:0 2px;flex-shrink:0">×</button>
        </div>
        ${!isCardio ? `
        <div style="display:flex;align-items:center;gap:8px;padding:7px 12px;border-bottom:1px solid var(--border);background:rgba(0,0,0,.02)">
          <span style="font-size:var(--text-sm, 11px);font-weight:500;color:var(--text-muted);white-space:nowrap">1 Rep Max</span>
          <input id="ls-orm-${bi}" class="field-input" style="width:72px;padding:4px 8px;font-size:var(--text-xl, 16px);text-align:center" type="number" step="0.5" placeholder="e.g. 100" ${block.oneRM ? weightInputAttrs(block.oneRM) : 'value=""'} oninput="window._logBlocks[${bi}].oneRM=this.value" onchange="flushLogState();renderLogExercises()">
          <span style="font-size:var(--text-sm, 11px);color:var(--text-muted)">${window._unitPrefs.weight}</span>
          <span style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-left:2px">${orm ? '— % 1RM will auto-fill weight' : '— enter to enable % 1RM'}</span>
        </div>
        ` : ''}
        <div style="padding:8px 12px 2px">
          <div style="display:grid;grid-template-columns:${GRID};gap:3px;margin-bottom:5px;align-items:end">
            ${colHeaders}
          </div>
          ${setsHtml}
          <div style="display:flex;gap:8px;margin-top:8px;justify-content:center">
            <button onclick="addLogSet(${bi},'copy')" style="flex:1 1 0;max-width:180px;min-height:44px;border:1px solid var(--border);background:var(--surface);border-radius:var(--radius-sm, 8px);padding:6px 12px;cursor:pointer;font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted)">Copy previous set</button>
            <button onclick="addLogSet(${bi},'blank')" style="flex:1 1 0;max-width:180px;min-height:44px;border:1px solid var(--border);background:var(--surface);border-radius:var(--radius-sm, 8px);padding:6px 12px;cursor:pointer;font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted)">+ Add new set</button>
          </div>
        </div>
      </div>
    `
  }).join('')
}

async function showLogSessionModal(clientId) {
  // Until 2026-12-24 a failed owner read fell back to "you" and a failed list opened the form with no workouts in it. Neither is safe to log a session against.
  const notLoaded = () => showToast('Could not load your workouts. Check your connection and try again.', 'error')
  const coachId = await _effectiveCoachIdForClient(clientId)      // logs its own reason
  if (!coachId) return notLoaded()
  // This was the ONLY workout_templates fetch missing these two filters — every sibling carries both.
  // Without them, logging a past session for a REAL client offered the coach's own PERSONAL templates
  // and every periodization week-clone ("Bench Press — W2") in the dropdown.
  const { data: templates, error } = await _libraryOnly(db.from('workout_templates').select('*, workout_template_exercises(*)').eq('coach_id', coachId).order('name'))
  if (error) { log.error('showLogSessionModal', 'workout list read failed', error); return notLoaded() }

  window._logBlocks = []

  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'log-session-modal'
  overlay.innerHTML = `
    <div class="modal modal-fullscreen-mobile" style="max-width:580px;max-height:90vh;overflow-y:auto">
      <div class="modal-header">
        <h2 class="modal-title">Log session</h2>
        <button class="modal-close" onclick="closeLogSessionModal()">Close</button>
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label">Session name <span style="color:var(--danger-text)">*</span></label>
          <input class="field-input" id="ls-name" placeholder="e.g. Upper Body A">
        </div>
        <div class="field">
          <label class="field-label">Date</label>
          <input class="field-input" id="ls-date" type="date" value="${_ymdLocal(new Date())}">
        </div>
      </div>
      <div class="field">
        <label class="field-label">Load from a workout</label>
        <select class="field-input" id="ls-template" onchange="loadTemplateIntoLog(this.value)">
          <option value="">— No workout / custom —</option>
          ${(templates || []).map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('')}
        </select>
      </div>

      <div id="ls-exercises" style="margin-top:4px"></div>

      <button id="ls-add-exercise" onclick="flushLogState();window._logBlocks.push({name:'',type:'strength',sets:[{}]});renderLogExercises();setTimeout(()=>{const blocks=document.querySelectorAll('#ls-exercises > div');const last=blocks[blocks.length-1];if(last){const inp=last.querySelector('input');if(inp)inp.focus()}},50)" style="margin:4px 0 12px;font-size:var(--text-base, 13px);color:var(--accent);background:none;border:none;cursor:pointer;padding:0;font-weight:600;display:block">+ Add exercise</button>

      <div class="field">
        <label class="field-label">Session notes</label>
        <textarea class="field-input" id="ls-notes" rows="2" style="resize:vertical" placeholder="How did the session go?"></textarea>
      </div>
      <p class="modal-error" id="ls-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeLogSessionModal()">Cancel</button>
        <button class="btn-primary" onclick="saveWorkoutSession('${escapeAttr(clientId)}')">Save session</button>
      </div>
    </div>
  `
  mountModal(overlay)
  _logSaveId = null; _logSaveFailed = false      // a fresh form is a fresh session (R4a: saveWorkoutSession keeps one id across retries)
  window._logTemplates = templates || []
}

function loadTemplateIntoLog(templateId) {
  const t = (window._logTemplates || []).find(t => t.id === templateId)
  window._logBlocks = []
  if (t) {
    document.getElementById('ls-name').value = t.name
    const sorted = (t.workout_template_exercises || []).sort((a, b) => a.order_index - b.order_index)
    sorted.forEach(ex => {
      const isCardio = ex.exercise_type === 'cardio'
      // An interval block also has exercise_type:'cardio' (the legacy-column derivation this whole
      // feature relies on), but its sets_json[0] has no duration/distanceM keys — mapping it through
      // the plain cardio branch below silently produced one blank row with the right name and zero
      // prescription, no error. This modal has no interval-block editor (its type <select> only
      // offers Strength/Cardio), so rather than inventing one here, seed the row with the block's
      // total time as a sane starting point for retroactive logging — the coach can still edit it.
      const isInterval = ex.metric_type === 'interval'
      let sets = []
      if (isInterval && ex.sets_json?.length) {
        const { total, hasUnknown } = _intervalTotalSecs(_expandIntervalBlock(ex.sets_json[0] || {}))
        sets = [{ duration: fmtRestCountdown(total) + (hasUnknown ? '+' : ''), distanceM: '' }]
      } else if (ex.sets_json?.length) {
        sets = ex.sets_json.map(s => {
          if (isCardio) return { duration: s.duration || '', distanceM: _cardioDistanceM(s) || '' }
          const repsStr = String(s.reps || '')
          const [rMin, rMax] = repsStr.includes('-') ? repsStr.split('-') : [repsStr, '']
          return { repsMin: rMin, repsMax: rMax, weight: s.weight || '', pctMin: '', pctMax: '', effort: s.rpe || '', rest: s.rest ? fmtDuration(s.rest) : '' }
        })
      } else {
        const count = ex.sets || 3
        const repsStr = String(ex.reps || '')
        const [rMin, rMax] = repsStr.includes('-') ? repsStr.split('-') : [repsStr, '']
        for (let i = 0; i < count; i++) {
          if (isCardio) sets.push({ duration: '', distanceM: '' })
          else sets.push({ repsMin: rMin, repsMax: rMax, weight: ex.weight_kg || '', pctMin: '', pctMax: '', effort: '', rest: '' })
        }
      }
      window._logBlocks.push({ name: ex.exercise_name, type: ex.exercise_type || 'strength', effortMode: 'RPE', oneRM: '', sets })
    })
  }
  renderLogExercises()
}

// The manual Log session form's session id: one per opening of the form, kept across retries of its Save (R4a).
let _logSaveId = null
let _logSaveFailed = false      // the last Save of this form failed: its rows are locked, and closing it tidies the server

async function saveWorkoutSession(clientId) {
  flushLogState()
  const name = document.getElementById('ls-name').value.trim()
  const errorEl = document.getElementById('ls-error')
  if (!name) { errorEl.textContent = 'Session name is required'; return }

  const blocks = window._logBlocks.filter(b => b.name.trim())
  if (blocks.length === 0) { errorEl.textContent = 'Add at least one exercise'; return }
  // Read before the first wait: the form can be gone by the time it ends.
  const templateId = document.getElementById('ls-template').value || null
  const date  = document.getElementById('ls-date').value
  const notes = document.getElementById('ls-notes').value.trim() || null

  // Derive coach_id from the client record — works for both coach and client self-logging.
  // MUST fail loud, not fall back to currentUser.id — see saveRunnerSession's identical fix, same
  // confirmed cross-tenant-write risk, 2026-07-30.
  // 2026-08-29 (weekly full-file review) — same fix as saveRunnerSession above, same reason. This is
  // the manual-log twin, and it had the same readability-is-not-ownership gap.
  if (!(await _verifyClientAccess('saveWorkoutSession', clientId))) {
    errorEl.textContent = 'Could not verify this client — please refresh and try again.'
    return
  }
  const { data: clientRecord, error: clientErr } = await dbq('saveWorkoutSession:clientLookup', db.from('clients').select('coach_id').eq('id', clientId).single(), { showUserError: false })
  if (!clientRecord) {
    log.error('saveWorkoutSession', 'client ownership could not be verified — refusing to save', clientErr)
    errorEl.textContent = 'Could not verify this client — please refresh and try again.'
    return
  }
  const coachId = clientRecord.coach_id || currentUser.id

  // R4a: one session id per opening of this form (reset in showLogSessionModal), chosen at the first Save; every id
  // below derives from it, so a second Save after a dropped connection writes the same rows instead of a second session.
  if (!_logSaveId) _logSaveId = crypto.randomUUID()
  const logId = _logSaveId
  log.info('saveWorkoutSession', 'saving session', { clientId, exerciseCount: blocks.length })
  const logRow = {
    id:          logId,
    coach_id:    coachId,
    client_id:   clientId,
    template_id: templateId,
    name,
    date,
    notes
  }

  // Resolve exercise names to library ids in parallel, not one lookup-per-block -- dedupe by
  // trimmed/lowercased name first so two blocks sharing a name (e.g. two "Bench Press" blocks)
  // don't race the same resolve-or-create check and risk creating a duplicate library entry.
  //
  // The lowercased string is only the DE-DUPE KEY. Resolving with it (as this did) made every exercise this
  // path auto-created land in the library lowercased — logging a past session with a new "Hack Squat" gave
  // "hack squat" — while the log row beside it kept the name as typed, so the two disagreed. The first-seen
  // name, as typed, is what is resolved and therefore what gets created. A Map, not a plain object: an
  // exercise named "constructor" or "__proto__" must not collide with an object's own properties.
  const nameByKey = new Map()
  blocks.forEach(b => { const k = b.name.trim().toLowerCase(); if (!nameByKey.has(k)) nameByKey.set(k, b.name.trim()) })
  const uniqueKeys = [...nameByKey.keys()]
  const resolvedIds = await Promise.all(uniqueKeys.map(k => _resolveExerciseIdForSave(nameByKey.get(k), coachId)))
  if (resolvedIds.includes(_EX_NOT_CHECKED)) {
    // This press sent nothing, and the form stays as it is. After an earlier failed Save, part of it may be on the server, so "not saved" would be a guess.
    errorEl.textContent = _logSaveFailed ? "Couldn't check your exercise list. Tap Save again when you have signal. The exercises and date are locked until it saves." : _EX_NOT_CHECKED_TEXT
    return
  }
  const idByKey = new Map(uniqueKeys.map((k, i) => [k, resolvedIds[i]]))

  const exerciseRows = blocks.map((block, bi) => ({
    id:            _stableUuid(`${logId}|ex|${bi}`),
    log_id:        logId,
    exercise_id:   idByKey.get(block.name.trim().toLowerCase()),
    exercise_name: block.name.trim(),
    exercise_type: block.type,
    order_index:   bi
  }))

  const allSets = []
  blocks.forEach((block, bi) => {
    const logExId = exerciseRows[bi].id
    block.sets.forEach((s, si) => {
      const row = { workout_log_exercise_id: logExId, set_number: si + 1 }
      if (block.type === 'cardio') {
        if (s.duration) row.duration_seconds = parseDuration(s.duration)
        // Metres in, metres out — same shape as saveRunnerSession. `distance` (km) stays readable so a
        // half-filled modal from before this change still saves the right number.
        if (s.distanceM)     row.distance_m = Math.round(parseFloat(s.distanceM))
        else if (s.distance) row.distance_m = Math.round(parseFloat(s.distance) * 1000)
        if (_hasNumVal(s.calories)) { const c = Number(s.calories); if (Number.isInteger(c) && c >= 0 && c <= 5000) row.calories = c }   // as saveRunnerSession
      } else {
        const rMin = parseInt(s.repsMin)
        if (!isNaN(rMin)) row.reps_achieved = rMin
        // Same falsy-zero shape as saveRunnerSession's weight guard (Jake, 2026-07-29) — this
        // sibling function was missed the first time since Jake's report came from the live runner,
        // not this manual Log Session modal, but a typed 0kg here was silently dropped the same way.
        if (_hasNumVal(s.weight)) row.weight_kg = parseFloat(s.weight)
        // _hasNumVal, not truthy: RIR 0 means "to failure" — a real, common prescription that a
        // truthy check silently discarded. Same falsy-zero shape as the weight guards above (Jake,
        // 2026-07-29), which was found at four sites in one bug; this was a fifth.
        // Through the same guard as the runner save, for the same reason: this builds ONE batched
        // workout_log_sets insert whose failure handler deletes the exercises AND the workout_logs
        // row, so a single out-of-range value can cost a whole manually-logged session. Round 1
        // guarded only the runner's copy; this was the other of exactly two writers.
        const effortVal = _effortOrNull(s.effort)
        if (effortVal !== null) {
          row.effort_type = block.effortMode === 'RIR' ? 'rir' : 'rpe'
          row.effort_value = effortVal
        }
        if (s.rest) row.notes = (row.notes || '') + `rest:${s.rest}`
      }
      if (Object.keys(row).length > 2) allSets.push({ id: _stableUuid(`${logId}|set|${bi}|${si}|`), ...row })
    })
  })

  // Same writer as the runner (R4a): no compensating deletes; the form stays open with what was typed, and Save again
  // completes the same session. After a failure the exercises, sets, date and template are locked: Save again rewrites
  // rows by their position, so an edit there would be skipped (the row already exists) or leave an old row behind while
  // the save still said "saved". The name and notes stay editable - the retry updates those.
  const res = await _persistSession('saveWorkoutSession', { logRow, exerciseRows, setRows: allSets })
  if (!res.ok) {
    _logSaveFailed = true
    _lockLogFormAfterFailedSave()
    const msg = _saveFailMessage(res, { form: true })
    errorEl.textContent = msg + ' The exercises and date are locked until it saves — close the form to discard it instead.'
    showToast(msg, 'error', 7000)      // replaces log.error's own "tag: message" toast
    return
  }

  log.ok('saveWorkoutSession', 'session fully saved', { clientId, logId })
  if (res.renameRefused) showToast(_renameRefusedMessage('Session', res), 'warn', 6000)
  else showToast('Session saved ✓', 'success', 2000)
  _logSaveId = null; _logSaveFailed = false
  closeModal('log-session-modal')
  window._logBlocks = []
  const tabContent = document.getElementById('tab-content')
  if (tabContent) renderClientWorkouts(clientId, tabContent)   // coach acting on a client's tab
  else _renderOwnDashboard()                                   // see app-core.js — solo-safe fallback
}

// saveWorkoutSession: a double tap now converges on one session (R4a), but the guard stays: a second press still costs a
// round trip and a duplicate toast, and closeModal is at the END, after every await.
guardReentry('saveWorkoutSession')

function _lockLogFormAfterFailedSave() {
  /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('#ls-date, #ls-template, #ls-add-exercise, #ls-exercises input, #ls-exercises select, #ls-exercises button, #ls-exercises textarea'))
    .forEach(el => { el.disabled = true })
}

// Closing the Log session form (✕ or Cancel). After a failed save, part of the session may be on the server: it is
// tidied the same way as a runner Discard. With no signal nothing can be tidied, and the form closes anyway with a note.
async function closeLogSessionModal() {
  // Not while a save is running (guardReentry's in-flight set): the save could land between the tidy's check and its delete.
  if (_writesInFlight.has('saveWorkoutSession')) return
  if (_logSaveId && _logSaveFailed) {
    const r = await _removePartialSave(_logSaveId)
    if (r === 'offline') showToast('No signal — part of this session may stay in the history. Delete it there if it appears.', 'warn', 7000)
    else if (r === 'saved') showToast('This session had already saved — it is in the history.', 'info', 6000)
    else if (r === 'refused') showToast('Part of this session could not be removed from the server.', 'warn', 6000)
  }
  _logSaveId = null; _logSaveFailed = false
  closeModal('log-session-modal')
}
guardReentry('closeLogSessionModal')

// Session review (MVP item 6, Jake 2026-10-31): a logged session beside the plan workout it came from (workout_logs.template_id). A session keeps no
// copy of its prescription, so `plan` is the workout as it is TODAY - changedSince says when it was edited after the session was saved. Pairs by
// exercise id, then by name; each logged row is used once. A plan exercise with no logged row, or with a logged row that has no sets (the hand-log
// form writes those), is "not done"; a logged one the plan lacks is "added". Per-set targets only where sets line up one to one: not cardio or
// interval, and - when the sets are known - only if as many sets were logged as planned (the runner numbers logged sets 1..N, so a skipped set
// would shift every target after it). `session` is { date, created_at } (or just the date). Pure: tests-node/session-review.test.mjs.
function _sessionVsPlan(logExercises, plan, session) {
  const sess = typeof session === 'string' ? { date: session } : (session || {})
  const planExs = plan ? [...(plan.workout_template_exercises || [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)) : []
  const key = n => (n || '').trim().toLowerCase()
  const flags = ex => {
    const mt = _resolveMetricType(ex.metric_type, ex.exercise_type, ex.sets_json?.[0])
    return { isCardio: mt === 'cardio', isInterval: mt === 'interval', isUnilateral: mt === 'unilateral', metricType: mt }
  }
  const prescribed = ex => {
    const sj = Array.isArray(ex.sets_json) && ex.sets_json.length ? ex.sets_json : null
    if (sj) return _fmtSetsCollapsed(sj, flags(ex))
    const n = Number(ex.sets) || 0
    return n ? `${n} set${n !== 1 ? 's' : ''}` : null
  }
  const targets = ex => {
    const f = flags(ex)
    if (f.isCardio || f.isInterval || !Array.isArray(ex.sets_json)) return []
    return ex.sets_json.map(s => { const t = _fmtSetDetail(s, { isUnilateral: f.isUnilateral }); return t === '—' ? null : t })
  }
  const logs = logExercises || []
  const used = new Set(), pairOf = new Map()
  for (const pass of ['id', 'name']) {
    for (const p of planExs) {
      if (pairOf.has(p)) continue
      const hit = logs.find(l => !used.has(l) && (pass === 'id' ? (p.exercise_id && l.exercise_id === p.exercise_id) : key(l.exercise_name) === key(p.exercise_name)))
      if (hit) { used.add(hit); pairOf.set(p, hit) }
    }
  }
  const planOf = new Map([...pairOf].map(([p, l]) => [l, p]))
  const empty = l => Array.isArray(l.workout_log_sets) && l.workout_log_sets.length === 0
  const rows = logs.map(l => {
    const p = planOf.get(l)
    let t = p ? targets(p) : [], targetsHidden = false
    if (t.length && Array.isArray(l.workout_log_sets) && l.workout_log_sets.length) {
      const nums = new Set(l.workout_log_sets.filter(s => !s.phase || s.phase === 'work').map(s => Number(s.set_number)))
      const logged = nums.size
      // Sets as a range (2026-12-07): the optional sets are the LAST ones, so a session that skipped them still lines up set for set. Only
      // when the sets logged are 1..N: a skipped set 2 with optional set 4 done would pair set 4 with set 3's target (review, 2026-12-07).
      const req = Array.isArray(p.sets_json) ? p.sets_json.filter(x => !x?.optional).length : t.length
      const firstN = [...nums].every(n => n >= 1 && n <= logged)
      if (logged >= req && logged < t.length && firstN) t = t.slice(0, logged)
      else if (logged !== t.length) { t = []; targetsHidden = true }
    }
    return { logId: l.id, status: plan ? (p ? (empty(l) ? 'not-done' : 'done') : 'added') : null, planName: p ? p.exercise_name : null, prescribed: p ? prescribed(p) : null, targets: t, targetsHidden }
  })
  // Edited after the session was SAVED (both server times, so no timezone in it); a session with no saved time falls back to its date.
  const changedSince = !plan?.updated_at ? false
    : sess.created_at ? Date.parse(plan.updated_at) > Date.parse(sess.created_at)
    : !!(sess.date && _ymdLocal(new Date(plan.updated_at)) > sess.date)
  return {
    hasPlan: !!plan,
    changedSince,
    planned: planExs.length,
    done: [...pairOf.values()].filter(l => !empty(l)).length,
    rows,
    notDone: planExs.filter(p => !pairOf.has(p)).map(p => ({ name: p.exercise_name, prescribed: prescribed(p) })),
  }
}

const _sessionDateText = d => _dateOnly(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
async function openWorkoutLog(logId, clientId) {
  // This screen is reachable by a CLIENT from their own session history (app-workouts.js), and it had
  // no role check at all: it rendered the coach's Delete button and an editable "Coach notes" box to
  // the very person the notes are written about. A client could overwrite their coach's feedback, or
  // delete the session. Solo is its own coach, so solo keeps the coach controls.
  const _isCoachView = currentProfile?.role !== 'client'
  // Opened from Train's History (or reopened by Back/Forward to its entry): its own history entry, so the phone's Back returns to History
  // (2026-12-05). Opened anywhere else, nothing changes. Before any await, as _subViewEnter asks.
  const subKey = 'session:' + logId, hs = history.state?.sub
  const keyed = hs === 'train:history' || hs === subKey
  if (keyed && _subViewEnter(subKey, { clientId })) return
  const el = document.getElementById('tab-content') || document.getElementById('main-content')
  el.innerHTML = '<div class="loading-state">Loading…</div>'
  const back = () => `<a class="back-btn page-back" href="#" onclick="backToClientWorkouts('${escapeAttr(clientId || (keyed && /** @type {any} */ (window)._soloClientId) || '')}');return false">${_PAGE_BACK_IC}All sessions</a>`
  const again = () => openWorkoutLog(logId, clientId)
  // Another page was opened, or Back was pressed, while this loaded: whatever that drew owns the screen now.
  const pageAtOpen = currentPage, left = () => currentPage !== pageAtOpen || (keyed && !_subViewIsCurrent(subKey))

  // Fetch log + exercises. workout_log_sets lacks an FK to workout_log_exercises in the schema,
  // so we fetch sets separately and merge rather than using nested PostgREST join.
  const { data: logRow, error: logErr } = await db
    .from('workout_logs')
    .select('*, workout_log_exercises(*)')
    .eq('id', logId)
    .single()
  if (logErr) { log.error('openWorkoutLog', 'fetch failed', logErr); if (left()) return; el.innerHTML = back() + _couldntOpenHtml('session', logErr, again); return }

  // The two ids must agree. Added 2026-08-29 by the weekly full-file review: this function takes
  // logId AND clientId independently and never compared them, yet `clientId` drives the "Last time"
  // comparison query, the Delete button's argument, and backToClientWorkouts. A coach calling
  // openWorkoutLog(<client A's log>, <client B's client id>) rendered A's session with **B's** history
  // as the baseline and volume delta, with nothing on screen saying so.
  //
  // Both ids are RLS-bounded to the caller's own tenant, so this is within-tenant MIS-ATTRIBUTION of
  // health data, not a cross-tenant leak — but a PT reading a baseline from the wrong person makes a
  // wrong programming decision, which is the harm that matters here.
  //
  // Deliberately does not refuse: it re-derives from the row we actually fetched, so a mismatched
  // caller gets the CORRECT client rather than an error. Refusing would risk breaking a legitimate
  // caller for no gain — the row is already the authority on whose session this is.
  // Reopened by Back/Forward after a reload, the entry's ctx (with the client id) is gone: the row says whose session it is (review 2026-12-05).
  if (!clientId && logRow?.client_id) clientId = logRow.client_id
  if (logRow && logRow.client_id && clientId && logRow.client_id !== clientId) {
    log.error('openWorkoutLog', 'clientId did not match the log — using the log\'s own client_id', { logId })
    clientId = logRow.client_id
  }

  const exIds = (logRow?.workout_log_exercises || []).map(e => e.id)
  const { data: allSets, error: setsErr } = exIds.length
    ? await db.from('workout_log_sets').select('*').in('workout_log_exercise_id', exIds).order('set_number')
    : { data: [], error: null }
  // Without its sets the page would say "No sets recorded", count none and call every exercise not done. So it names the session and its exercises, and stops there.
  if (setsErr) {
    log.error('openWorkoutLog', 'sets fetch failed', setsErr)
    if (left()) return
    const names = [...logRow.workout_log_exercises].sort((a, b) => a.order_index - b.order_index)
    el.innerHTML = `${back()}
      <h2 style="font-size:var(--text-3xl, 20px);font-weight:700;margin-bottom:4px">${escapeHtml(logRow.name)}</h2>
      <p style="color:var(--text-muted)">${_sessionDateText(logRow.date)}</p>
      ${_couldntLoadHtml('the sets', again)}
      <div class="card"><div class="card-body" data-sets-failed>${names.map(ex => `<div style="padding:6px 0;font-weight:600">${escapeHtml(ex.exercise_name)}${ex.client_notes ? `<div style="font-weight:400;color:var(--text-muted)">${escapeHtml(ex.client_notes)}</div>` : ''}</div>`).join('')}</div></div>
      ${logRow.notes ? `<div class="card" style="margin-top:8px"><div class="card-body" style="white-space:pre-wrap">${escapeHtml(logRow.notes)}</div></div>` : ''}`
    return
  }

  // Merge sets back onto exercises — rename to `session` to avoid shadowing the log utility
  const session = { ...logRow, workout_log_exercises: (logRow?.workout_log_exercises || []).map(ex => ({ ...ex, workout_log_sets: (allSets || []).filter(s => s.workout_log_exercise_id === ex.id) })) }

  const exercises = (session.workout_log_exercises || []).sort((a, b) => a.order_index - b.order_index)
  const dateStr = _sessionDateText(session.date)

  // Session review: the plan workout this session came from, as it is today (_sessionVsPlan). A failed or thrown read never hides what was done.
  let plan = null, planFailed = false
  if (session.template_id) {
    try {
      const { data, error } = await db.from('workout_templates')
        .select('id, updated_at, workout_template_exercises(id, exercise_id, exercise_name, exercise_type, metric_type, sets, sets_json, order_index)')
        .eq('id', session.template_id).maybeSingle()
      if (error) { planFailed = true; log.error('openWorkoutLog', 'plan read failed', error) } else plan = data
    } catch (e) { planFailed = true; log.error('openWorkoutLog', 'plan read threw', { logId }) }
  }
  const review = _sessionVsPlan(exercises, plan, { date: session.date, created_at: session.created_at })
  const reviewOf = new Map(review.rows.map(r => [r.logId, r]))
  // No link: never trained from a plan workout, or that workout was since deleted (the link is ON DELETE SET NULL) - so say only what is known.
  const reviewNote = !session.template_id ? 'No plan workout is linked to this session.'
    : planFailed ? 'Could not load the plan for this session. What was done is below.'
    : !plan ? 'The plan workout for this session is no longer available.'
    : `${review.done} of ${review.planned} planned exercise${review.planned !== 1 ? 's' : ''} done.${review.changedSince ? ' The plan was changed after this session: the targets shown are today\'s.' : ''}`

  // Fetch previous session with same name for comparison
  let prevSession = null, prevFailed = false
  const { data: prevLog, error: prevErr } = await db.from('workout_logs')
    .select('id, date, workout_log_exercises!inner(*)')      // !inner: the last REAL session (_isRealSession); compared with an abandoned one, everything lifted today read as a gain
    .eq('client_id', clientId).eq('name', session.name)
    .lt('date', session.date).order('date', { ascending: false }).limit(1).maybeSingle()   // no earlier session is normal: .single() turned it into a red 406 in the console
  if (prevErr) { prevFailed = true; log.error('openWorkoutLog', 'previous session read failed', prevErr) }
  if (prevLog) {
    const prevExIds = (prevLog.workout_log_exercises || []).map(e => e.id)
    const { data: prevSets, error: prevSetsErr } = prevExIds.length
      ? await db.from('workout_log_sets').select('*').in('workout_log_exercise_id', prevExIds)
      : { data: [], error: null }
    if (prevSetsErr) { prevFailed = true; log.error('openWorkoutLog', 'previous sets read failed', prevSetsErr) }      // compared with no sets, today's whole volume read as a gain
    else prevSession = { ...prevLog, workout_log_exercises: (prevLog.workout_log_exercises || []).map(ex => ({ ...ex, workout_log_sets: (prevSets || []).filter(s => s.workout_log_exercise_id === ex.id) })) }
  }

  // Compute summary stats
  const allSetsFlat = exercises.flatMap(ex => ex.workout_log_sets || [])
  // Work rounds only — see the finish-screen note. This is the surface where the disagreement was
  // most damaging: the coach and the athlete were looking at the same session and reading different
  // set counts off it. Volume deliberately still spans every row: `phase` is only ever written on
  // the cardio branch, so warm-up/cool-down rows carry no weight_kg and contribute nothing anyway.
  const totalSets   = _countableSets(allSetsFlat).length
  const totalVol    = allSetsFlat.reduce((sum, s) => sum + ((parseFloat(s.weight_kg)||0) * (parseInt(s.reps_achieved)||0)), 0)
  const prevSetsFlat = prevSession ? (prevSession.workout_log_exercises || []).flatMap(ex => ex.workout_log_sets || []) : []
  const prevVol      = prevSetsFlat.reduce((sum, s) => sum + ((parseFloat(s.weight_kg)||0) * (parseInt(s.reps_achieved)||0)), 0)
  const volDelta     = prevSession ? totalVol - prevVol : null

  // Build a map of exercise name → prev sets for per-exercise comparison
  const prevExMap = {}
  if (prevSession) {
    for (const ex of (prevSession.workout_log_exercises || [])) {
      prevExMap[ex.exercise_name] = ex.workout_log_sets || []
    }
  }

  const thStyle = `text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);padding:0 12px 8px 0`

  if (left()) return
  el.innerHTML = `
    ${back()}

    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:16px;flex-wrap:wrap">
      <div>
        <h2 style="font-size:var(--text-3xl, 20px);font-weight:700;margin-bottom:4px">${escapeHtml(session.name)}</h2>
        <p style="color:var(--text-muted)">${dateStr}</p>
      </div>
      ${_isCoachView ? `<button class="btn-danger" style="font-size:var(--text-base, 13px);padding:6px 12px" onclick="deleteWorkoutLog('${escapeAttr(logId)}','${escapeAttr(clientId)}')">Delete</button>` : ''}
    </div>

    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:20px">
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius, 10px);padding:10px 12px;text-align:center">
        <div style="font-size:var(--legacy-text-17, 17px);font-weight:700">${totalVol > 0 ? Math.round(weightToPref(totalVol)).toLocaleString()+' '+window._unitPrefs.weight : '—'}</div>
        <div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-top:2px">Volume</div>
        ${volDelta !== null && totalVol > 0 ? `<div style="font-size:11px;font-weight:600;margin-top:3px;color:${volDelta >= 0 ? '#10b981' : '#ef4444'}">${volDelta >= 0 ? '+' : ''}${Math.round(weightToPref(volDelta)).toLocaleString()} ${window._unitPrefs.weight}</div>` : ''}
      </div>
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius, 10px);padding:10px 12px;text-align:center">
        <div style="font-size:var(--legacy-text-17, 17px);font-weight:700">${totalSets}</div>
        <div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-top:2px">Sets</div>
      </div>
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius, 10px);padding:10px 12px;text-align:center">
        <div style="font-size:var(--legacy-text-17, 17px);font-weight:700">${exercises.length}</div>
        <div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-top:2px">Exercises</div>
      </div>
    </div>

    <div class="sr-note${review.changedSince || planFailed ? ' sr-note-warn' : ''}" data-session-review="${!session.template_id ? 'none' : planFailed ? 'failed' : !plan ? 'gone' : review.changedSince ? 'changed' : 'plan'}">${escapeHtml(reviewNote)}</div>
    ${prevFailed ? '<div class="sr-note sr-note-warn" data-prev-failed>Could not load the session before this one, so there is nothing to compare it with.</div>' : ''}

    ${exercises.length === 0 ? `<div class="empty-state"><div class="empty-text">No exercises recorded</div></div>` :
      exercises.map((ex, i) => {
        const sets = (ex.workout_log_sets || []).sort((a, b) => a.set_number - b.set_number)
        const isCardio = ex.exercise_type === 'cardio'
        const mt = _resolveMetricType(ex.metric_type, ex.exercise_type, sets[0])
        const isJumpHeight = mt === 'jump_height'
        const isJumpDistance = mt === 'jump_distance'
        const hasCal   = isCardio && sets.some(s => _hasNumVal(s.calories))   // a Calories column only where one was recorded (2026-12-05)
        const hasRpe   = !isCardio && !isJumpHeight && !isJumpDistance && sets.some(s => s.effort_value != null)
        // Effort is stored WITH its scale (`effort_type`: 'rpe' | 'rir'), and the two run in OPPOSITE
        // directions — RIR 2 means two reps left in the tank (near-maximal), RPE 2 is a warmup. So
        // hardcoding "RPE" here didn't merely mislabel a logged RIR, it inverted its meaning. Derive it.
        // Legacy rows predate effort_type and read back null; those were written by the RPE-only path,
        // so null falls back to 'RPE' rather than to the ambiguous label.
        const effortScales = [...new Set(sets.filter(s => s.effort_value != null)
          .map(s => s.effort_type === 'rir' ? 'RIR' : 'RPE'))]
        // One exercise can only mix scales if it was logged across two sessions with different modes.
        // Rare, but silently showing one label over both would be the same inversion again — so when
        // they disagree the column goes generic and every cell carries its own scale.
        const effortMixed = effortScales.length > 1
        const effortLabel = effortMixed ? 'Effort' : (effortScales[0] || 'RPE')
        const prevSets = _countableSets(prevExMap[ex.exercise_name] || [])
        const prevVol  = prevSets.reduce((sum, s) => sum + ((parseFloat(s.weight_kg)||0) * (parseInt(s.reps_achieved)||0)), 0)
        const prevSummary = prevSets.length
          ? (isCardio
              ? `${prevSets.length} set${prevSets.length > 1 ? 's' : ''}`
              : prevVol > 0 ? `${Math.round(weightToPref(prevVol)).toLocaleString()} ${window._unitPrefs.weight} volume` : `${prevSets.length} set${prevSets.length > 1 ? 's' : ''}`)
          : null
        // Every row is still SHOWN — a warm-up that happened is data, and hiding it would just move
        // the confusion. But `set_number` counts every row, so a 4-round interval with a warm-up and
        // a cool-down rendered "Set 1 … Set 6" directly under a header now reading "4 sets". Name the
        // non-work rounds and number the work rounds 1..N, so the table agrees with its own summary.
        // A unilateral set is saved as two rows (left, right) sharing one set number: label them "Set 1 L" / "Set 1 R", not "Set 1" / "Set 2"
        // (review, 2026-10-31 - the Target column put set 1's target beside a row labelled "Set 2").
        let _workN = 0
        const setLabels = sets.map(s =>
          s.phase === 'warmup' ? 'Warm-up'
          : s.phase === 'cooldown' ? 'Cool-down'
          : s.side === 'left' || s.side === 'right' ? `Set ${Number(s.set_number) || ++_workN} ${s.side === 'left' ? 'L' : 'R'}`
          : 'Set ' + (++_workN))
        // The plan's target for each row, by its set number (a unilateral set is two rows sharing one number). Cardio and interval have none.
        const rv = reviewOf.get(ex.id) || { status: null, prescribed: null, targets: [], targetsHidden: false }
        const hasTarget = !isCardio && rv.targets.length > 0
        const targetFor = (s, si) => rv.targets[(Number(s.set_number) || si + 1) - 1] ?? null
        return `
          <div class="card" style="margin-bottom:12px">
            <div class="card-body">
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px">
                <div style="width:26px;height:26px;border-radius:50%;background:rgba(99,102,241,.12);display:flex;align-items:center;justify-content:center;font-size:var(--text-sm, 11px);font-weight:700;color:var(--accent);flex-shrink:0">${i+1}</div>
                <span style="font-weight:600;font-size:var(--legacy-text-15, 15px)">${escapeHtml(ex.exercise_name)}</span>
                ${isCardio ? `<span style="font-size:var(--text-sm, 11px);font-weight:600;padding:1px 7px;border-radius:var(--radius-xs, 4px);background:rgba(6,182,212,.12);color:#06b6d4">Cardio</span>` : ''}
                ${rv.status === 'added' ? '<span class="sr-tag" data-sr-status="added">Added</span>' : rv.status === 'not-done' ? '<span class="sr-tag" data-sr-status="not-done">Not done</span>' : ''}
              </div>
              ${rv.prescribed ? `<div class="sr-presc" data-sr-prescribed>Prescribed: ${escapeHtml(rv.prescribed)}</div>` : ''}
              ${rv.targetsHidden ? '<div class="sr-presc" data-sr-targets-hidden>Sets logged differ from the plan, so targets are not matched set by set.</div>' : ''}
              ${prevSummary ? `<div style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-left:36px;margin-bottom:10px">Last time: ${prevSummary}</div>` : `<div style="margin-bottom:10px"></div>`}
              ${ex.client_notes ? `<div style="font-size:var(--text-md, 12px);color:var(--text);background:rgba(99,102,241,.06);border-radius:var(--radius-sm, 8px);padding:8px 10px;margin-bottom:10px"><span style="font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;font-size:var(--text-xs, 10px)">Client note</span><div style="margin-top:2px;white-space:pre-wrap">${escapeHtml(ex.client_notes)}</div></div>` : ''}
              ${sets.length === 0 ? `<div style="color:var(--text-muted);font-size:var(--text-base, 13px)">No sets recorded</div>` : `
                <table${hasTarget ? ' class="sr-table"' : ''} style="width:100%;border-collapse:collapse">
                  <thead>
                    <tr style="border-bottom:1px solid var(--border)">
                      <th style="${thStyle}">Set</th>
                      ${hasTarget ? '<th class="sr-th">Target</th>' : ''}
                      ${isCardio
                        ? `<th style="${thStyle}">Duration</th><th style="${thStyle}">Distance</th>${hasCal ? `<th style="${thStyle}">Calories</th>` : ''}`
                        : isJumpHeight
                        ? `<th style="${thStyle}">Height (${window._unitPrefs.jumpHeight === 'in' ? 'in' : 'cm'})</th><th style="${thStyle}">Jumps</th>`
                        : isJumpDistance
                        ? `<th style="${thStyle}">Distance (m)</th><th style="${thStyle}">Jumps</th>`
                        : `<th style="${thStyle}">Reps</th><th style="${thStyle}">Weight</th>${hasRpe ? `<th style="${thStyle}">${effortLabel}</th>` : ''}`
                      }
                    </tr>
                  </thead>
                  <tbody>
                    ${sets.map((s, si) => `
                      <tr style="border-bottom:1px solid var(--border)">
                        <td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px);color:var(--text-muted);font-weight:600">${setLabels[si]}</td>
                        ${hasTarget ? `<td class="sr-td" data-sr-target>${escapeHtml(targetFor(s, si) || '—')}</td>` : ''}
                        ${isCardio
                          ? `<td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px)">${s.duration_seconds ? fmtDuration(s.duration_seconds) : '—'}</td><td style="padding:8px 0;font-size:var(--text-base, 13px)">${_hasNumVal(s.distance_m) ? fmtDistanceM(s.distance_m) : '—'}</td>${hasCal ? `<td style="padding:8px 0 8px 12px;font-size:var(--text-base, 13px)" data-cal>${_hasNumVal(s.calories) ? escapeHtml(String(s.calories)) : '—'}</td>` : ''}`
                          : isJumpHeight
                          ? `<td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px)">${_hasNumVal(s.height_cm) ? fmtJumpHeight(s.height_cm, { spaced: true }) : '—'}</td><td style="padding:8px 0;font-size:var(--text-base, 13px)">${escapeHtml(s.reps_achieved || '—')}</td>`
                          : isJumpDistance
                          ? `<td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px)">${_hasNumVal(s.distance_m) ? fmtDistanceM(s.distance_m) : '—'}</td><td style="padding:8px 0;font-size:var(--text-base, 13px)">${escapeHtml(s.reps_achieved || '—')}</td>`
                          : `<td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px)">${escapeHtml(s.reps_achieved || '—')}</td><td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px)">${_hasNumVal(s.weight_kg) ? fmtWeight(s.weight_kg, { spaced: true }) : '—'}</td>${hasRpe ? `<td style="padding:8px 0;font-size:var(--text-base, 13px)">${escapeHtml(s.effort_value != null ? (effortMixed ? (s.effort_type === 'rir' ? 'RIR ' : 'RPE ') + s.effort_value : s.effort_value) : '—')}</td>` : ''}`
                        }
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              `}
            </div>
          </div>
        `
      }).join('')
    }
    ${review.notDone.length ? `<div class="card sr-notdone" data-sr-notdone><div class="card-body">
      <div class="sr-notdone-h">Not done</div>
      ${review.notDone.map(n => `<div class="sr-notdone-row"><span>${escapeHtml(n.name)}</span>${n.prescribed ? `<span class="sr-presc">${escapeHtml(n.prescribed)}</span>` : ''}</div>`).join('')}
    </div></div>` : ''}
    <div class="card" style="margin-top:8px">
      <div class="card-body">
        <div style="font-size:var(--text-sm, 11px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:8px">${_isPersonalView() ? 'Notes' : 'Coach notes'}</div>
        ${_isCoachView
          ? `<textarea id="wl-coach-notes" class="field-input" rows="3" placeholder="${_isPersonalView() ? 'Anything to remember about this session' : 'Add coaching feedback, cues, or observations…'}" style="resize:vertical">${escapeHtml(session.notes)}</textarea>
             <button onclick="saveCoachNotes('${escapeAttr(logId)}')" class="btn-primary" style="margin-top:8px;font-size:var(--text-base, 13px);padding:7px 16px">Save notes</button>
             <span id="wl-notes-saved" style="display:none;margin-left:10px;font-size:var(--text-md, 12px);color:var(--success-fg);font-weight:600">Saved ✓</span>`
          : session.notes
            ? `<div style="white-space:pre-wrap;font-size:var(--text-lg, 14px);line-height:1.5">${escapeHtml(session.notes)}</div>`
            : `<div style="font-size:var(--text-base, 13px);color:var(--text-muted)">No notes from your coach yet.</div>`}
      </div>
    </div>
  `
}

function backToClientWorkouts(clientId) {
  if (document.getElementById('tab-content')) {
    renderClientWorkouts(clientId, document.getElementById('tab-content'))
  } else if (clientId === /** @type {any} */ (window)._soloClientId) {
    openTrainHistory()      // your own sessions live under Train › History now (2026-12-05 audit A17); the Workouts tab no longer lists them
  } else {
    navigate('workouts')
  }
}

async function saveCoachNotes(logId) {
  // Defence in depth. The UI no longer renders this control for a client, but the function is on
  // window and callable from DevTools, and the query anchored on `id` alone — leaning entirely on RLS,
  // which very plausibly permits a client to write their own workout_logs row. Coach notes are the
  // coach's, not the client's.
  if (currentProfile?.role === 'client') { log.warn('saveCoachNotes', 'blocked: coach notes are not client-writable'); return }
  const notes = document.getElementById('wl-coach-notes')?.value.trim() || null
  // .select() + rowcount: the `.eq('coach_id', …)` anchor duplicates the RLS policy exactly, so the
  // ONLY case where it bites is the case the policy already refuses — and that returns
  // { data: [], error: null }. Concretely: a client transferred between coaches keeps coach_id = the
  // OLD coach on every pre-transfer row, so the new coach typed feedback, saw a green "Saved ✓", and
  // wrote nothing. Discoverable only by reloading.
  const { data: updated, error } = await db.from('workout_logs').update({ notes }).eq('id', logId).eq('coach_id', currentUser.id).select('id')
  if (error) { log.error('saveCoachNotes', 'update failed', error); showToast('Could not save your notes — try again', 'error'); return }
  if (!updated?.length) {
    log.error('saveCoachNotes', 'update touched no rows — permission denied or session gone', { logId })
    showToast('Those notes could not be saved — you may not own this session', 'error')
    return
  }
  const saved = document.getElementById('wl-notes-saved')
  if (saved) { saved.style.display = 'inline'; setTimeout(() => saved.style.display = 'none', 2000) }
}

async function deleteWorkoutLog(logId, clientId) {
  // Same reasoning as saveCoachNotes: the button is no longer rendered for a client, but the function
  // is callable from the console and the delete anchored on `id` alone.
  if (currentProfile?.role === 'client') { log.warn('deleteWorkoutLog', 'blocked: clients cannot delete sessions'); return }
  if (!(await confirmDialog('Delete this session? This cannot be undone.', { title: 'Delete session?', confirmLabel: 'Delete', danger: true }))) return
  log.info('deleteWorkoutLog', 'deleting session', { logId })
  // Worse than the notes case: without the rowcount check this navigated AWAY as though the session
  // were gone, so the row reappearing on the next render read as a separate bug entirely.
  const { data: removed, error } = await db.from('workout_logs').delete().eq('id', logId).eq('coach_id', currentUser.id).select('id')
  if (error) { log.error('deleteWorkoutLog', 'delete failed', error); showToast('Could not delete that session — try again', 'error'); return }
  if (!removed?.length) {
    log.error('deleteWorkoutLog', 'delete removed no rows — permission denied or already gone', { logId })
    showToast('That session could not be deleted — you may not own it', 'error')
    return
  }
  log.ok('deleteWorkoutLog', 'session deleted', { logId })
  backToClientWorkouts(clientId)
}

// ─── UTILS ────────────────────────────────────────────────────────────────────
function closeModal(id) {
  document.getElementById(id)?.remove()
}

// ─── PERFORMANCE TRACKING ─────────────────────────────────────────────────────

const PERF_CATEGORIES = [
  { id: 'strength',    label: 'Strength',     units: ['kg', 'lbs'],              placeholder: 'e.g. Squat 1RM, Bench Press' },
  { id: 'cardio',      label: 'Cardio',       units: ['min', 'sec', 'km', 'mi'], placeholder: 'e.g. 5k Run, 400m Sprint' },
  { id: 'body_metric', label: 'Body Metric',  units: ['cm', 'in', 'kg', 'lbs'],  placeholder: 'e.g. Vertical Jump, Broad Jump' },
  { id: 'benchmark',   label: 'Benchmark',    units: ['min', 'sec', 'reps'],     placeholder: 'e.g. Fran, Cindy, Murph' },
]

const PERF_COLOURS = {
  strength:    '#6366f1',
  cardio:      '#06b6d4',
  body_metric: '#f59e0b',
  benchmark:   '#22c55e',
}

