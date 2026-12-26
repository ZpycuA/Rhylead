/*!
 * Rhylead Studio application.
 * Wires the compiler, audio engine, editor, stage, mixer, MIDI and home screen.
 */
(function () {
  'use strict';

  const Core = window.RhylCore;
  const Compiler = window.RhylCompiler;
  const Synth = window.RhylSynth;
  const AudioEngine = window.RhylAudio;
  const Midi = window.RhylMidi;
  const Demos = window.RhyleadDemos || [];
  const Guide = window.RhyleadGuide || { tabs: [] };

  const STORAGE_KEY = 'rhylead.session.v1';
  const ICON_PLAY = '<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"><path d="M8 5.5l11 6.5-11 6.5z" fill="currentColor"></path></svg>';
  const ICON_PAUSE = '<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"><rect x="7" y="5" width="3.4" height="14" rx="1.2" fill="currentColor"></rect><rect x="13.6" y="5" width="3.4" height="14" rx="1.2" fill="currentColor"></rect></svg>';

  const PARAM_LABELS = {
    volume: 'VOLUME ×', pan: 'PAN', reverb: 'REVERB ×', delay: 'DELAY ×', filter: 'FILTER Hz'
  };
  const STAGE_LABELS = { arrange: 'ARRANGEMENT', notes: 'NOTES', automation: 'AUTOMATION' };
  const STAGE_HINTS = {
    arrange: '点击音符试听 · 点击空白处定位播放头 · 点击轨道名选中',
    notes: '点击音符试听 · 点击空白处定位播放头',
    automation: '点击曲线上任意点可定位 · 参数切换在右上角'
  };
  const AMBIENT_LABELS = {
    rain: 'Rain', wind: 'Wind', ocean: 'Ocean', vinyl: 'Vinyl', stream: 'Stream',
    fire: 'Fire', room: 'Room', riser: 'Riser'
  };
  const AMBIENT_COLORS = {
    rain: '#7cc4ff', wind: '#7de3c6', ocean: '#4aa8d8', vinyl: '#ffd166',
    stream: '#8ee0ff', fire: '#ff8a6b', room: '#a3a8b6', riser: '#c7a4ff'
  };
  const KEYBOARD_NOTES = {
    a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11,
    k: 12, o: 13, l: 14, p: 15, ';': 16, "'": 17
  };
  const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
  const PLAYBACK_TAIL_SECONDS = 1.4;

  const state = {
    demos: Demos,
    demoId: null,
    entered: false,
    homeOpen: false,
    homeResumePlayback: false,
    score: null,
    lastGoodCode: '',
    lastCompileError: null,
    mix: { masterGain: 0.85, channels: {} },
    selectedTrackId: null,
    stageMode: 'arrange',
    automationParam: null,
    editorTab: 'score',
    loopEnabled: false,
    loopRegion: null,
    playing: false,
    startingPlayback: false,
    playGeneration: 0,
    currentBeat: 0,
    audioContext: null,
    session: null,
    audition: null,
    auditionTrackId: null,
    rafId: null,
    saveTimer: null,
    autoRunTimer: null,
    autoRun: false,
    keybedOpen: false,
    keybedOctave: 4,
    mixerCollapsed: false,
    outputLines: [],
    meterEls: new Map(),
    meterValues: new Map(),
    masterMeterValue: 0,
    stripEls: new Map(),
    modalStack: [],
    guideTab: 'language',
    midiAccess: null,
    midiEnabled: false,
    midiDevices: [],
    midiStarting: false,
    midiImporting: false,
    renderingWav: false,
    focusBeforeHome: null,
    booted: false
  };

  let ui = null;
  let editor = null;
  let stage = null;

  // ---------------------------------------------------------------------------
  // Small utilities
  // ---------------------------------------------------------------------------

  function $(id) { return document.getElementById(id); }
  function $$(selector) { return Array.prototype.slice.call(document.querySelectorAll(selector)); }
  function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
  function finite(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function safeCssColor(value, fallback) {
    const s = typeof value === 'string' ? value.trim() : '';
    if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
    if (/^rgba?\([\d\s.,%]+\)$/.test(s)) return s;
    if (/^hsla?\([\d\s.,%deg]+\)$/.test(s)) return s;
    return fallback;
  }
  function trackColor(track) { return safeCssColor(track && track.color, '#ff8a6b'); }
  function formatSeconds(seconds) { return Core.formatSeconds(seconds, 1); }
  function formatPan(value) {
    if (!value || Math.abs(value) < 0.005) return 'C';
    return (value < 0 ? 'L' : 'R') + Math.round(Math.abs(value) * 100);
  }
  function formatPercent(value) { return Math.round(clamp(value, 0, 2) * 100) + '%'; }
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  }
  function timeLabel(date) { return date.toTimeString().slice(0, 8); }
  function nowLabel() { return timeLabel(new Date()); }
  function slugFilename(value) {
    const s = String(value == null ? '' : value).trim()
      .replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    return (s || 'rhylead').slice(0, 72);
  }
  function scoreTrack(score, id) {
    return score && score.tracks ? score.tracks.find((t) => t.id === id) || null : null;
  }
  function selectedTrack() { return scoreTrack(state.score, state.selectedTrackId); }
  function eventCount(score) {
    if (!score) return 0;
    return score.tracks.reduce((n, t) => n + (t.notes ? t.notes.length : 0) + (t.ambient ? t.ambient.length : 0), 0);
  }
  function activeMeta(score) {
    if (!score) return '—';
    return score.tracks.length + ' 轨 · ' + eventCount(score) + ' 事件';
  }
  function cloneMixState() {
    const channels = {};
    Object.keys(state.mix.channels || {}).forEach((id) => { channels[id] = Object.assign({}, state.mix.channels[id]); });
    return { masterGain: state.mix.masterGain, channels: channels };
  }
  function later(fn, ms) { return window.setTimeout(fn, ms || 0); }

  // ---------------------------------------------------------------------------
  // Toasts, clipboard, downloads
  // ---------------------------------------------------------------------------

  function pushToast(message, type, duration) {
    if (!ui || !ui.toastLayer) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (type || 'info');
    el.innerHTML = '<span class="toast-dot"></span><span>' + escapeHtml(message) + '</span>';
    ui.toastLayer.appendChild(el);
    const ms = duration || 2800;
    window.setTimeout(() => {
      el.classList.add('is-leaving');
      window.setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 280);
    }, ms);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fall through */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => {
      try { if (a.parentNode) a.parentNode.removeChild(a); } catch (e) { /* ignore */ }
      URL.revokeObjectURL(url);
    }, 16000);
  }

  // ---------------------------------------------------------------------------
  // Saving / loading
  // ---------------------------------------------------------------------------

  function setSaveIndicator(text, unsaved) {
    if (!ui) return;
    ui.saveIndicator.textContent = text;
    ui.saveIndicator.classList.toggle('is-unsaved', !!unsaved);
  }

  function sessionPayload() {
    return {
      v: 1,
      code: editor ? editor.getValue() : '',
      lastGoodCode: state.lastGoodCode || '',
      mix: cloneMixState(),
      demoId: state.demoId,
      autoRun: !!state.autoRun,
      stageMode: state.stageMode,
      automationParam: state.automationParam,
      selectedTrackId: state.selectedTrackId,
      keybedOctave: state.keybedOctave,
      mixerCollapsed: !!state.mixerCollapsed,
      savedAt: Date.now()
    };
  }

  function saveSession() {
    if (!state.entered || !editor || !state.score) return false;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sessionPayload()));
      setSaveIndicator('SAVED', false);
      return true;
    } catch (e) {
      setSaveIndicator('UNSAVED', true);
      return false;
    }
  }

  function scheduleSave() {
    if (!state.entered) {
      setSaveIndicator('PREVIEW', false);
      return;
    }
    setSaveIndicator('UNSAVED', true);
    if (state.saveTimer) window.clearTimeout(state.saveTimer);
    state.saveTimer = window.setTimeout(() => {
      state.saveTimer = null;
      saveSession();
    }, 380);
  }

  function readSavedSession() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object' || typeof data.code !== 'string') return null;
      return data;
    } catch (e) { return null; }
  }

  function sanitizeSavedMix(mix) {
    const out = { masterGain: undefined, channels: {} };
    if (!mix || typeof mix !== 'object') return out;
    if (Number.isFinite(Number(mix.masterGain))) out.masterGain = clamp(Number(mix.masterGain), 0, 1.5);
    if (mix.channels && typeof mix.channels === 'object') {
      Object.keys(mix.channels).forEach((id) => {
        const ch = mix.channels[id];
        if (!ch || typeof ch !== 'object') return;
        out.channels[id] = Object.assign({}, ch);
      });
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Audio context and auditions
  // ---------------------------------------------------------------------------

  function getOrCreateAudio() {
    if (state.audioContext) return state.audioContext;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) {
      pushToast('这个页面环境不支持 Web Audio。', 'err', 4200);
      return null;
    }
    let ctx = null;
    try { ctx = new Ctor({ latencyHint: 'interactive' }); } catch (e) {
      try { ctx = new Ctor(); } catch (err) {
        pushToast('无法启动音频引擎：' + (err && err.message ? err.message : 'Web Audio unavailable'), 'err', 4200);
        return null;
      }
    }
    state.audioContext = ctx;
    try {
      ctx.addEventListener('statechange', () => {
        updateAudioInfoUI();
        updateTransportUI();
      });
    } catch (e) { /* older engines */ }
    updateAudioInfoUI();
    return ctx;
  }

  async function ensureAudioRunning() {
    const ctx = getOrCreateAudio();
    if (!ctx) return null;
    if (ctx.state !== 'running') {
      try { await ctx.resume(); } catch (e) {
        pushToast('浏览器暂时阻止了音频启动，请再按一次播放。', 'warn', 3200);
        return null;
      }
    }
    updateAudioInfoUI();
    return ctx;
  }

  function updateAudioInfoUI() {
    if (!ui || !ui.audioInfo) return;
    const ctx = state.audioContext;
    ui.audioInfo.textContent = ctx
      ? 'Web Audio · ' + (ctx.sampleRate / 1000).toFixed(1) + ' kHz'
      : 'Web Audio · —';
  }

  function disposeAudition() {
    if (state.audition) {
      try { state.audition.dispose(); } catch (e) { /* ignore */ }
    }
    state.audition = null;
    state.auditionTrackId = null;
  }

  function getAudition(trackId) {
    const track = scoreTrack(state.score, trackId);
    if (!track) return null;
    const ctx = getOrCreateAudio();
    if (!ctx) return null;
    if (ctx.state !== 'running') {
      try { ctx.resume().catch(() => {}); } catch (e) { /* ignore */ }
    }
    if (state.audition && state.auditionTrackId === trackId) return state.audition;
    disposeAudition();
    try {
      state.audition = new AudioEngine.Audition(ctx, state.score, trackId, state.mix);
      state.auditionTrackId = trackId;
      return state.audition;
    } catch (err) {
      pushToast('试听初始化失败：' + (err && err.message ? err.message : 'audio error'), 'err', 3600);
      return null;
    }
  }

  function previewEvent(trackId, event) {
    if (!event) return;
    if (state.selectedTrackId !== trackId) selectTrack(trackId);
    const track = scoreTrack(state.score, trackId);
    if (!track) return;
    const audition = getAudition(trackId);
    if (!audition) return;
    try {
      if (event.kind === 'note') {
        audition.playNote(event.midi, Math.max(0.62, event.vel || 0.82), Synth.auditionDuration(track));
      } else if (event.kind === 'drum') {
        audition.playDrum(event.sound, Math.max(0.65, event.vel || 0.86));
      } else if (event.kind === 'ambient') {
        audition.playAmbient(event.type, 2.4);
      }
    } catch (err) {
      pushToast('试听失败：' + (err && err.message ? err.message : 'audio error'), 'err', 3000);
    }
  }

  function previewSelectedTrack() {
    const track = selectedTrack();
    if (!track) {
      pushToast('先选择一条轨道。', 'warn', 2200);
      return;
    }
    const audition = getAudition(track.id);
    if (!audition) return;
    try {
      if (track.engine === 'drumkit') {
        const firstDrum = (track.notes || []).find((ev) => ev.kind === 'drum');
        audition.playDrum(firstDrum ? firstDrum.sound : 'kick', 0.86);
      } else if (track.engine === 'ambient') {
        const firstAmbient = (track.ambient || [])[0];
        audition.playAmbient(firstAmbient ? firstAmbient.type : 'rain', 2.3);
      } else {
        const firstNote = (track.notes || []).find((ev) => ev.kind === 'note');
        const fallback = track.engine === 'bass' ? 36 : 60;
        audition.playNote(firstNote ? firstNote.midi : fallback, 0.86, Synth.auditionDuration(track));
      }
    } catch (err) {
      pushToast('试听失败：' + (err && err.message ? err.message : 'audio error'), 'err', 3000);
    }
  }

  // ---------------------------------------------------------------------------
  // Code editor and compile
  // ---------------------------------------------------------------------------

  function onEditorChanged() {
    scheduleSave();
    if (state.autoRun) {
      if (state.autoRunTimer) window.clearTimeout(state.autoRunTimer);
      state.autoRunTimer = window.setTimeout(() => {
        state.autoRunTimer = null;
        if (state.homeOpen || !state.entered) return;
        compileNow({ auto: true });
      }, 700);
    }
  }

  function onEditorCursor(pos) {
    if (!ui) return;
    ui.lineCol.textContent = 'Ln ' + pos.line + ', Col ' + pos.column;
  }

  function resetCompileError() {
    state.lastCompileError = null;
    if (!ui) return;
    ui.compileError.hidden = true;
    ui.compileError.dataset.line = '';
    if (editor) editor.setErrorLine(null);
  }

  function formatCompileError(err) {
    let message = err && err.message ? err.message : String(err);
    if (err && err.name === 'SyntaxError') message = '语法错误：' + message;
    if (err && err.line) message = '第 ' + err.line + ' 行：' + message;
    return message;
  }

  function showCompileError(err) {
    state.lastCompileError = err;
    if (!ui) return;
    ui.compileError.hidden = false;
    ui.compileError.dataset.line = err && err.line ? String(err.line) : '';
    ui.compileErrorText.textContent = formatCompileError(err);
    if (editor) editor.setErrorLine(err && err.line ? err.line : null);
    setCompileStatus('编译失败', 'error', err && state.playing ? '上一版仍在播放' : '');
  }

  function setCompileStatus(text, kind, extra) {
    if (!ui) return;
    ui.compileStatus.textContent = extra ? text + ' · ' + extra : text;
    ui.compileDot.className = 'status-dot' + (kind === 'ok' ? ' is-ok' : kind === 'error' ? ' is-error' : kind === 'busy' ? ' is-busy' : '');
  }

  // ---------------------------------------------------------------------------
  // Console / output
  // ---------------------------------------------------------------------------

  function normalizeLogLevel(level) {
    if (level === 'warn' || level === 'error' || level === 'summary') return level;
    return 'info';
  }

  function renderOutput() {
    if (!ui) return;
    ui.outBadge.textContent = state.outputLines.length > 99 ? '99+' : String(state.outputLines.length);
    if (!state.outputLines.length) {
      ui.consoleList.innerHTML = '<div class="console-empty">暂无输出。运行一次代码，这里会显示编译摘要、log()、警告和错误。</div>';
      return;
    }
    const html = state.outputLines.map((line) =>
      '<div class="log-line is-' + line.level + '"><span class="log-time">' + escapeHtml(line.time) +
      '</span><span class="log-body">' + escapeHtml(line.text) + '</span></div>'
    ).join('');
    ui.consoleList.innerHTML = html;
    if (state.editorTab === 'output') ui.consoleList.scrollTop = ui.consoleList.scrollHeight;
  }

  function pushOutput(text, level) {
    state.outputLines.push({ time: nowLabel(), level: normalizeLogLevel(level), text: String(text) });
    if (state.outputLines.length > 500) state.outputLines.splice(0, state.outputLines.length - 500);
    renderOutput();
  }

  function clearOutput() {
    state.outputLines = [];
    renderOutput();
  }

  function appendCompileOutput(score, labels) {
    const logs = score.logs || [];
    logs.forEach((log) => pushOutput(log.text, log.level));
    (score.warnings || []).forEach((warning) => pushOutput('警告：' + warning, 'warn'));
    const seconds = score.totalBeats * 60 / score.bpm;
    pushOutput(
      '编译完成 · ' + score.tracks.length + ' 轨 · ' + eventCount(score) + ' 事件 · ' +
      score.bars + ' 小节 · ' + score.bpm + ' BPM · ' + formatSeconds(seconds),
      'summary'
    );
    if (labels) {
      labels.forEach((label) => pushOutput(label, 'info'));
    }
  }

  function appendCompileError(err) {
    pushOutput('编译失败 · ' + formatCompileError(err), 'error');
  }

  // ---------------------------------------------------------------------------
  // Stage presentation
  // ---------------------------------------------------------------------------

  function loopInfo() {
    const score = state.score;
    if (!score || !state.loopEnabled) return { enabled: false };
    const region = state.loopRegion || { start: 0, end: score.totalBeats };
    return {
      enabled: true,
      start: clamp(finite(region.start, 0), 0, score.totalBeats),
      end: clamp(finite(region.end, score.totalBeats), 0, score.totalBeats)
    };
  }

  function effectiveLoopRegion() {
    const info = loopInfo();
    if (!info.enabled) return null;
    if (info.end - info.start < 0.02) return { start: 0, end: state.score.totalBeats };
    return { start: info.start, end: info.end };
  }

  function ensureAutomationParam() {
    const track = selectedTrack();
    const autos = track ? (track.automations || []) : [];
    if (!autos.length) {
      state.automationParam = null;
      return;
    }
    if (!state.automationParam || !autos.some((a) => a.param === state.automationParam)) {
      state.automationParam = autos[0].param;
    }
  }

  function syncStageTabButtons() {
    if (!ui) return;
    ui.stageTabButtons.forEach((btn) => {
      const active = btn.getAttribute('data-stage-view') === state.stageMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  function syncAutomationSelector() {
    if (!ui) return;
    const track = selectedTrack();
    const autos = track ? (track.automations || []) : [];
    const select = ui.automationParamSelect;
    if (!autos.length) {
      select.innerHTML = '';
      select.disabled = true;
      ui.automationSelectWrap.hidden = true;
      return;
    }
    select.disabled = false;
    select.innerHTML = autos.map((a) => {
      const label = PARAM_LABELS[a.param] || a.param.toUpperCase();
      return '<option value="' + escapeHtml(a.param) + '">' + escapeHtml(label) + '</option>';
    }).join('');
    if (state.automationParam) select.value = state.automationParam;
    ui.automationSelectWrap.hidden = state.stageMode !== 'automation';
  }

  function refreshStagePresentation() {
    if (!stage) return;
    ensureAutomationParam();
    syncStageTabButtons();
    syncAutomationSelector();
    stage.setAutomationParam(state.automationParam);
    updateStageChrome();
    updateStageEmpty();
  }

  function updateStageChrome() {
    if (!ui) return;
    const score = state.score;
    const track = selectedTrack();
    ui.stageEyebrow.textContent = STAGE_LABELS[state.stageMode] || 'ARRANGEMENT';
    ui.stageHint.textContent = STAGE_HINTS[state.stageMode] || '';
    let crumb = '—';
    if (score) {
      if (state.stageMode === 'notes') {
        crumb = track ? track.name + ' · ' + track.label : '选择一条轨道';
      } else if (state.stageMode === 'automation') {
        crumb = track
          ? track.name + ' · ' + (state.automationParam ? (PARAM_LABELS[state.automationParam] || state.automationParam) : '暂无自动化')
          : '选择一条轨道';
      } else {
        crumb = score.tracks.length + ' 轨 · ' + score.bars + ' 小节 · ' + score.bpm + ' BPM';
      }
    }
    ui.stageCrumb.textContent = crumb;
    if (track) {
      ui.stageSelected.textContent = track.name + ' · ' + track.label;
      ui.selectedDot.style.background = trackColor(track);
    } else {
      ui.stageSelected.textContent = '—';
      ui.selectedDot.style.background = 'var(--faint)';
    }
    if (ui.stageCanvas) {
      ui.stageCanvas.setAttribute('aria-label', state.stageMode === 'arrange'
        ? '编曲时间线'
        : state.stageMode === 'notes'
          ? '钢琴卷帘：' + (track ? track.name : '未选中')
          : '自动化视图：' + (track ? track.name : '未选中'));
    }
    if (state.stageMode !== 'automation') {
      updateHoverReadout(null);
    }
  }

  function updateHoverReadout(hit) {
    if (!ui) return;
    if (hit) {
      ui.stageHover.textContent = (hit.title || '') + (hit.detail ? ' · ' + hit.detail : '');
    } else {
      ui.stageHover.textContent = '';
    }
  }

  function updateStageEmpty() {
    if (!ui) return;
    const score = state.score;
    let show = false;
    let title = '';
    let text = '';
    if (!score) {
      show = true; title = '没有可显示的乐谱'; text = '在左侧写下一段代码并运行。';
    } else if (state.stageMode === 'arrange') {
      if (!score.tracks.length) {
        show = true; title = '你的时间线还是空的'; text = '在左侧写一条 track()，加上几个音符，然后按 Run。';
      } else if (!eventCount(score)) {
        show = true; title = '时间线还没有声音'; text = '给轨道加上 .note()、.chord()、.steps() 或 .ambient()。';
      }
    } else if (state.stageMode === 'notes') {
      const track = selectedTrack();
      if (!track) {
        show = true; title = '先选择一条轨道'; text = '在编曲视图里点击左侧的轨道名。';
      } else if (!track.notes.length && !track.ambient.length) {
        show = true; title = '这条轨道还没有声音'; text = '写下一些音符，或给它加上环境层。';
      }
    } else if (state.stageMode === 'automation') {
      const track = selectedTrack();
      if (!track) {
        show = true; title = '先选择一条轨道'; text = '在编曲视图里点击左侧的轨道名。';
      } else if (!(track.automations || []).length) {
        show = true; title = '还没有自动化曲线'; text = '用 .automate("volume", [[0, 1], [8, 0.25]]) 写一条参数曲线。';
      }
    }
    ui.stageEmpty.hidden = !show;
    if (show) {
      ui.stageEmptyTitle.textContent = title;
      ui.stageEmptyText.textContent = text;
    }
  }

  // ---------------------------------------------------------------------------
  // Project UI / mixer / inspector
  // ---------------------------------------------------------------------------

  function updateProjectUI() {
    if (!ui) return;
    const score = state.score;
    const title = score ? score.title || 'Untitled Score' : 'Rhylead';
    ui.projectTitleTop.textContent = title;
    ui.topBpm.textContent = score ? score.bpm + ' BPM' : '— BPM';
    document.title = score ? title + ' — Rhylead' : 'Rhylead — Code-driven Music Studio';
  }

  function reconcileMix(score, forceReset) {
    const old = state.mix || { masterGain: undefined, channels: {} };
    const oldChannels = old.channels || {};
    const next = {
      masterGain: forceReset || !Number.isFinite(Number(old.masterGain))
        ? score.master.gain
        : clamp(Number(old.masterGain), 0, 1.5),
      channels: {}
    };
    score.tracks.forEach((track) => {
      const preset = AudioEngine.defaultChannel(track);
      const entry = (!forceReset && oldChannels[track.id]) ? oldChannels[track.id] : null;
      next.channels[track.id] = entry ? AudioEngine.normalizeChannel(track, entry) : preset;
    });
    state.mix = next;
  }

  function syncMasterUI() {
    if (!ui) return;
    const gain = clamp(finite(state.mix.masterGain, 0.85), 0, 1.5);
    ui.masterGain.value = String(Math.round(gain * 100));
    ui.masterGainValue.textContent = gain.toFixed(2);
    ui.masterGain.title = Math.round(gain * 100) + '%';
  }

  function syncMixerSub() {
    if (!ui) return;
    const score = state.score;
    if (!score) { ui.mixerSub.textContent = '—'; return; }
    let autos = 0;
    let solos = 0;
    score.tracks.forEach((t) => {
      autos += (t.automations || []).length;
      const ch = state.mix.channels[t.id];
      if (ch && ch.solo) solos++;
    });
    let text = score.tracks.length + ' channels';
    if (autos) text += ' · ' + autos + ' automation' + (autos === 1 ? '' : 's');
    if (solos) text += ' · ' + solos + ' solo';
    ui.mixerSub.textContent = text;
  }

  function applyMixToAudio() {
    if (state.session) {
      try { state.session.applyMix(state.mix); } catch (e) { /* ignore */ }
    }
    if (state.audition) {
      try { state.audition.applyMix(state.mix); } catch (e) { /* ignore */ }
    }
    if (stage) stage.setMix(state.mix);
  }

  function buildStripHtml(track) {
    const ch = state.mix.channels[track.id] || AudioEngine.defaultChannel(track);
    const color = trackColor(track);
    return '' +
      '<div class="strip" data-track-id="' + escapeHtml(track.id) + '" style="--track-color:' + color + '">' +
        '<div class="strip-head">' +
          '<button class="strip-name-btn" type="button" data-action="select" title="选择轨道">' +
            '<span class="strip-dot"></span><span class="strip-name">' + escapeHtml(track.name) + '</span>' +
          '</button>' +
          '<span class="strip-ms">' +
            '<button class="ms-btn" type="button" data-action="mute" title="静音" aria-label="' + escapeHtml(track.name) + ' 静音" aria-pressed="false">M</button>' +
            '<button class="ms-btn" type="button" data-action="solo" title="独奏" aria-label="' + escapeHtml(track.name) + ' 独奏" aria-pressed="false">S</button>' +
          '</span>' +
        '</div>' +
        '<div class="strip-inst">' + escapeHtml(track.label || track.instrument) + '</div>' +
        '<div class="strip-main">' +
          '<div class="fader-wrap">' +
            '<input class="strip-fader" type="range" min="0" max="200" step="1" value="' + Math.round(clamp(ch.gain, 0, 2) * 100) + '" data-action="gain" aria-label="' + escapeHtml(track.name) + ' 音量">' +
          '</div>' +
          '<div class="strip-meter" aria-hidden="true"><span class="strip-meter-fill" data-meter-id="' + escapeHtml(track.id) + '"></span></div>' +
        '</div>' +
      '</div>';
  }

  function renderMixer() {
    if (!ui) return;
    const score = state.score;
    const tracks = score ? score.tracks : [];
    state.stripEls = new Map();
    state.meterEls = new Map();
    if (!tracks.length) {
      ui.mixerStrips.innerHTML = '<div class="mixer-empty">还没有通道。运行一条 track()，推子就会出现在这里。</div>';
    } else {
      ui.mixerStrips.innerHTML = tracks.map(buildStripHtml).join('');
      $$('#mixerStrips .strip').forEach((el) => state.stripEls.set(el.getAttribute('data-track-id'), el));
      $$('#mixerStrips [data-meter-id]').forEach((el) => state.meterEls.set(el.getAttribute('data-meter-id'), el));
    }
    syncStripStates();
    syncMixerSub();
    syncMasterUI();
    resetMetersUI();
  }

  function syncStripStates() {
    if (!ui) return;
    const score = state.score;
    if (!score) return;
    let anySolo = false;
    score.tracks.forEach((t) => {
      const ch = state.mix.channels[t.id];
      if (ch && ch.solo) anySolo = true;
    });
    score.tracks.forEach((t) => {
      const el = state.stripEls.get(t.id);
      if (!el) return;
      const ch = state.mix.channels[t.id] || AudioEngine.defaultChannel(t);
      const muted = ch.mute || (anySolo && !ch.solo);
      el.classList.toggle('is-selected', t.id === state.selectedTrackId);
      el.classList.toggle('is-muted', muted);
      const muteBtn = el.querySelector('[data-action="mute"]');
      const soloBtn = el.querySelector('[data-action="solo"]');
      if (muteBtn) { muteBtn.classList.toggle('is-active', !!ch.mute); muteBtn.setAttribute('aria-pressed', ch.mute ? 'true' : 'false'); }
      if (soloBtn) { soloBtn.classList.toggle('is-active', !!ch.solo); soloBtn.setAttribute('aria-pressed', ch.solo ? 'true' : 'false'); }
    });
  }

  function syncInspectorControls() {
    if (!ui) return;
    const track = selectedTrack();
    const ch = track ? state.mix.channels[track.id] : null;
    if (!track || !ch) return;
    ui.inspPan.value = String(Math.round(ch.pan * 100));
    ui.inspPanValue.textContent = formatPan(ch.pan);
    ui.inspReverb.value = String(Math.round(ch.reverb * 100));
    ui.inspReverbValue.textContent = formatPercent(ch.reverb);
    ui.inspDelay.value = String(Math.round(ch.delay * 100));
    ui.inspDelayValue.textContent = formatPercent(ch.delay);
    ui.inspDrive.value = String(Math.round(ch.drive * 100));
    ui.inspDriveValue.textContent = formatPercent(ch.drive);
  }

  function updateInspector() {
    if (!ui) return;
    const track = selectedTrack();
    const has = !!track;
    ui.channelInspector.classList.toggle('is-empty', !has);
    ui.inspectorName.textContent = has ? track.name : '—';
    ui.inspectorInst.textContent = has ? (track.label || track.instrument) : '选择一条轨道';
    ui.btnAudition.disabled = !has;
    ui.btnResetChannel.disabled = !has;
    [ui.inspPan, ui.inspReverb, ui.inspDelay, ui.inspDrive].forEach((input) => { input.disabled = !has; });
    if (has) {
      syncInspectorControls();
    } else {
      ui.inspPan.value = '0'; ui.inspPanValue.textContent = 'C';
      ui.inspReverb.value = '0'; ui.inspReverbValue.textContent = '0%';
      ui.inspDelay.value = '0'; ui.inspDelayValue.textContent = '0%';
      ui.inspDrive.value = '0'; ui.inspDriveValue.textContent = '0%';
    }
  }

  function patchChannel(trackId, patch) {
    const ch = state.mix.channels[trackId];
    if (!ch) return;
    const next = Object.assign({}, ch, patch);
    next.gain = clamp(finite(next.gain, ch.gain), 0, 2);
    next.pan = clamp(finite(next.pan, ch.pan), -1, 1);
    next.reverb = clamp(finite(next.reverb, ch.reverb), 0, 1);
    next.delay = clamp(finite(next.delay, ch.delay), 0, 1);
    next.drive = clamp(finite(next.drive, ch.drive), 0, 1);
    next.mute = !!next.mute;
    next.solo = !!next.solo;
    state.mix.channels[trackId] = next;
    applyMixToAudio();
    if (trackId === state.selectedTrackId) syncInspectorControls();
    syncStripStates();
    syncMixerSub();
    scheduleSave();
  }

  function resetMetersUI() {
    if (!ui) return;
    state.meterEls.forEach((el) => { el.style.height = '0%'; });
    state.masterMeterValue = 0;
    if (ui.masterMeterFill) ui.masterMeterFill.style.width = '0%';
    state.meterValues.clear();
  }

  function meterVisual(rms) {
    const db = 20 * Math.log10(Math.max(1e-6, rms || 0));
    const norm = clamp((db + 52) / 52, 0, 1);
    return Math.pow(norm, 1.25);
  }

  function updateMeters() {
    if (!ui || !state.session) return;
    state.meterEls.forEach((el, id) => {
      const target = meterVisual(state.session.getTrackLevel(id));
      const prev = state.meterValues.get(id) || 0;
      const next = target > prev ? target : prev * 0.88 + target * 0.12;
      state.meterValues.set(id, next);
      el.style.height = (next * 100).toFixed(1) + '%';
    });
    const masterTarget = meterVisual(state.session.getMasterLevel());
    const prevMaster = state.masterMeterValue || 0;
    const master = masterTarget > prevMaster ? masterTarget : prevMaster * 0.88 + masterTarget * 0.12;
    state.masterMeterValue = master;
    if (ui.masterMeterFill) ui.masterMeterFill.style.width = (master * 100).toFixed(1) + '%';
  }

  // ---------------------------------------------------------------------------
  // Transport
  // ---------------------------------------------------------------------------

  function updatePositionReadout() {
    if (!ui) return;
    const score = state.score;
    if (!score) {
      ui.posBars.textContent = '—:—:—';
      ui.posSec.textContent = '—';
      return;
    }
    ui.posBars.textContent = Core.formatBarsBeats(state.currentBeat, score.meter, 4);
    ui.posSec.textContent = formatSeconds(state.currentBeat * 60 / score.bpm);
  }

  function updateTransportUI() {
    if (!ui) return;
    ui.playIcon.innerHTML = state.playing ? ICON_PAUSE : ICON_PLAY;
    ui.btnPlay.setAttribute('aria-label', state.playing ? '暂停' : '播放');
    ui.btnPlay.title = state.playing ? '暂停 (Space)' : '播放 (Space)';
    ui.btnLoop.classList.toggle('is-active', !!state.loopEnabled);
    ui.btnLoop.setAttribute('aria-pressed', state.loopEnabled ? 'true' : 'false');
    ui.audioDot.classList.toggle('is-playing', !!state.playing);
    ui.audioDot.classList.toggle('is-ready', !state.playing && !!state.audioContext);
    updatePositionReadout();
    const title = state.score ? (state.score.title || 'Untitled Score') : 'Rhylead';
    document.title = title + ' — Rhylead' + (state.playing ? ' · playing' : '');
  }

  function cancelTicker() {
    if (state.rafId !== null) {
      window.cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  function cancelPlaybackForChange() {
    state.playGeneration++;
    state.startingPlayback = false;
    if (state.session) {
      try { state.session.dispose(); } catch (e) { /* ignore */ }
      state.session = null;
    }
    state.playing = false;
    cancelTicker();
    resetMetersUI();
    if (stage) stage.setAutoFollow(false);
  }

  function startTicker() {
    cancelTicker();
    if (state.playing) state.rafId = window.requestAnimationFrame(tick);
  }

  function tick() {
    state.rafId = null;
    const session = state.session;
    if (!state.playing || !session || !state.score) return;
    const ctx = state.audioContext;
    let pos = session.getPosition();
    if (!session.loop) {
      const endAt = session.getEndCtxTime();
      if (ctx && ctx.currentTime >= endAt + PLAYBACK_TAIL_SECONDS) {
        finishPlayback();
        return;
      }
      state.currentBeat = Math.min(state.score.totalBeats, Math.max(0, pos));
    } else {
      state.currentBeat = Math.max(0, pos);
    }
    updatePositionReadout();
    stage.setPlayhead(state.currentBeat);
    updateMeters();
    state.rafId = window.requestAnimationFrame(tick);
  }

  function finishPlayback() {
    state.playGeneration++;
    if (state.session) {
      try { state.session.dispose(); } catch (e) { /* ignore */ }
      state.session = null;
    }
    state.playing = false;
    state.startingPlayback = false;
    cancelTicker();
    resetMetersUI();
    state.currentBeat = 0;
    if (stage) {
      stage.setAutoFollow(false);
      stage.setPlayhead(0);
    }
    updateTransportUI();
  }

  async function startPlaybackAt(beat) {
    if (!state.score) return;
    if (state.playing || state.startingPlayback) return;
    const gen = ++state.playGeneration;
    state.startingPlayback = true;
    try {
      const ctx = await ensureAudioRunning();
      if (!ctx || gen !== state.playGeneration) return;
      const loop = state.loopEnabled;
      let region = loop ? effectiveLoopRegion() : null;
      if (loop && !region) region = { start: 0, end: state.score.totalBeats };
      let startBeat = clamp(finite(beat, 0), 0, state.score.totalBeats);
      if (loop) {
        if (startBeat < region.start - 1e-6 || startBeat >= region.end - 1e-6) startBeat = region.start;
      } else if (startBeat >= state.score.totalBeats - 1e-6) {
        startBeat = 0;
      }
      const session = new AudioEngine.Session(ctx, state.score, state.mix, {
        startBeat: startBeat,
        loopEnabled: !!loop,
        loopRegion: region || undefined
      });
      session.start();
      state.session = session;
      state.playing = true;
      state.startingPlayback = false;
      state.currentBeat = session.originBeat === undefined ? startBeat : session.originBeat;
      resetMetersUI();
      if (stage) {
        stage.setAutoFollow(true);
        stage.setPlayhead(state.currentBeat);
      }
      updateTransportUI();
      startTicker();
    } catch (err) {
      state.startingPlayback = false;
      state.playing = false;
      state.session = null;
      pushToast('无法开始播放：' + (err && err.message ? err.message : 'audio error'), 'err', 3800);
      updateTransportUI();
    }
  }

  function pausePlayback() {
    if (!state.playing && !state.startingPlayback) return;
    let pos = state.currentBeat;
    if (state.session) {
      try { pos = state.session.getPosition(); } catch (e) { /* ignore */ }
    }
    cancelPlaybackForChange();
    state.currentBeat = clamp(finite(pos, 0), 0, state.score ? state.score.totalBeats : 0);
    if (stage) stage.setPlayhead(state.currentBeat);
    updateTransportUI();
  }

  function stopPlayback() {
    cancelPlaybackForChange();
    state.currentBeat = 0;
    if (stage) stage.setPlayhead(0);
    updateTransportUI();
  }

  function togglePlayback() {
    if (state.playing || state.startingPlayback) pausePlayback();
    else startPlaybackAt(state.currentBeat);
  }

  function skipToStart() {
    const wasActive = state.playing || state.startingPlayback;
    cancelPlaybackForChange();
    state.currentBeat = 0;
    if (wasActive) {
      startPlaybackAt(0);
    } else {
      if (stage) stage.setPlayhead(0);
      updateTransportUI();
    }
  }

  function toggleLoop() {
    if (!state.score) return;
    const wasActive = state.playing || state.startingPlayback;
    const beat = state.session ? state.session.getPosition() : state.currentBeat;
    state.loopEnabled = !state.loopEnabled;
    if (wasActive) {
      cancelPlaybackForChange();
      state.currentBeat = clamp(finite(beat, 0), 0, state.score.totalBeats);
      startPlaybackAt(state.currentBeat);
    } else {
      if (stage) stage.setPlayhead(state.currentBeat);
      updateTransportUI();
    }
    if (stage) stage.setLoopInfo(loopInfo());
    updateTransportUI();
  }

  function seekToBeat(beat) {
    if (!state.score) return;
    let target = clamp(finite(beat, 0), 0, state.score.totalBeats);
    if (state.loopEnabled) {
      const region = effectiveLoopRegion();
      if (region && (target < region.start - 1e-6 || target >= region.end - 1e-6)) target = region.start;
    }
    const wasActive = state.playing || state.startingPlayback;
    if (wasActive) {
      cancelPlaybackForChange();
      state.currentBeat = target;
      startPlaybackAt(target);
    } else {
      state.currentBeat = target;
      if (stage) stage.setPlayhead(target);
      updateTransportUI();
    }
  }

  // ---------------------------------------------------------------------------
  // Score installation
  // ---------------------------------------------------------------------------

  function installScore(score, options) {
    const opts = options || {};
    state.score = score;
    reconcileMix(score, !!opts.forceMixReset);
    if (!state.selectedTrackId || !score.tracks.some((t) => t.id === state.selectedTrackId)) {
      state.selectedTrackId = score.tracks.length ? score.tracks[0].id : null;
    }
    state.loopRegion = score.loop ? { start: score.loop.start, end: score.loop.end } : null;
    state.loopEnabled = !!score.loop;
    state.currentBeat = clamp(finite(state.currentBeat, 0), 0, score.totalBeats);
    if (state.currentBeat >= score.totalBeats - 1e-6) state.currentBeat = 0;
    disposeAudition();
    ensureAutomationParam();

    if (stage) {
      stage.setScore(score, { resetView: !!opts.resetView });
      stage.setMix(state.mix);
      stage.setMode(state.stageMode);
      stage.setSelectedTrack(state.selectedTrackId);
      stage.setLoopInfo(loopInfo());
      stage.setAutoFollow(false);
    }
    updateLoopUI();
    updateProjectUI();
    renderMixer();
    updateInspector();
    refreshStagePresentation();
    syncEditorTabsUI();
    updateTransportUI();
    if (stage) stage.setPlayhead(state.currentBeat);
    if (state.keybedOpen) renderKeybed();
  }

  function updateLoopUI() {
    if (ui) {
      ui.btnLoop.classList.toggle('is-active', !!state.loopEnabled);
      ui.btnLoop.setAttribute('aria-pressed', state.loopEnabled ? 'true' : 'false');
    }
    if (stage) stage.setLoopInfo(loopInfo());
  }

  function compileNow(options) {
    const opts = options || {};
    if (!editor) return false;
    const code = editor.getValue();
    const wasActive = state.playing || state.startingPlayback;
    const beat = state.session ? state.session.getPosition() : state.currentBeat;
    let score;
    try {
      score = Compiler.compileSource(code);
    } catch (err) {
      if (opts.clearOutput) clearOutput();
      showCompileError(err);
      appendCompileError(err);
      saveSession();
      return false;
    }
    if (state.autoRunTimer) {
      window.clearTimeout(state.autoRunTimer);
      state.autoRunTimer = null;
    }
    if (wasActive) cancelPlaybackForChange();
    state.currentBeat = wasActive ? beat : state.currentBeat;
    if (opts.clearOutput) clearOutput();
    state.lastGoodCode = code;
    state.entered = true;
    installScore(score, { forceMixReset: !!opts.forceMixReset, resetView: !!opts.resetView });
    resetCompileError();
    setCompileStatus('已编译', 'ok', score.tracks.length + ' 轨 · ' + eventCount(score) + ' 事件');
    appendCompileOutput(score);
    if (opts.stageMode) setStageMode(opts.stageMode, { noSave: true });
    if (opts.editorTab) setEditorTab(opts.editorTab);
    saveSession();
    if (wasActive && opts.resumeIfPlaying !== false) {
      startPlaybackAt(state.currentBeat);
    }
    return true;
  }

  function applyPreviewScore(demo) {
    editor.setValue(demo.code);
    state.lastGoodCode = demo.code;
    state.score = null;
    state.mix = { masterGain: undefined, channels: {} };
    state.selectedTrackId = null;
    state.automationParam = null;
    state.loopEnabled = false;
    state.loopRegion = null;
    state.currentBeat = 0;
    let score;
    try {
      score = Compiler.compileSource(demo.code);
    } catch (err) {
      if (ui) {
        ui.compileError.hidden = false;
        ui.compileErrorText.textContent = formatCompileError(err);
        ui.compileError.dataset.line = err && err.line ? String(err.line) : '';
      }
      setCompileStatus('示例编译失败', 'error');
      return false;
    }
    installScore(score, { forceMixReset: true, resetView: true });
    resetCompileError();
    setCompileStatus('已载入示例', 'ok', score.tracks.length + ' 轨');
    appendCompileOutput(score);
    return true;
  }

  // ---------------------------------------------------------------------------
  // Stage interaction
  // ---------------------------------------------------------------------------

  function selectTrack(trackId, options) {
    const track = scoreTrack(state.score, trackId);
    if (!track) return;
    if (state.selectedTrackId === trackId) return;
    state.selectedTrackId = trackId;
    disposeAudition();
    if (stage) {
      stage.setSelectedTrack(trackId);
      ensureAutomationParam();
      stage.setAutomationParam(state.automationParam);
    }
    refreshStagePresentation();
    syncStripStates();
    updateInspector();
    if (state.keybedOpen) renderKeybed();
    scheduleSave();
    void options;
  }

  function setStageMode(mode, options) {
    const opts = options || {};
    if (mode !== 'arrange' && mode !== 'notes' && mode !== 'automation') mode = 'arrange';
    const changed = state.stageMode !== mode;
    state.stageMode = mode;
    if (changed && stage) stage.setMode(mode);
    ensureAutomationParam();
    syncStageTabButtons();
    syncAutomationSelector();
    if (stage) {
      stage.setAutomationParam(state.automationParam);
      stage.setMode(mode);
    }
    updateStageChrome();
    updateStageEmpty();
    if (!opts.noSave) scheduleSave();
  }

  function setAutomationParam(param) {
    state.automationParam = param || null;
    if (stage) stage.setAutomationParam(state.automationParam);
    syncAutomationSelector();
    updateStageChrome();
    updateStageEmpty();
    scheduleSave();
  }

  function setStageModeUIOnly() {
    syncStageTabButtons();
    syncAutomationSelector();
  }

  // ---------------------------------------------------------------------------
  // Editor tabs / snippets
  // ---------------------------------------------------------------------------

  function setEditorTab(tab) {
    state.editorTab = tab === 'output' ? 'output' : 'score';
    syncEditorTabsUI();
  }

  function syncEditorTabsUI() {
    if (!ui) return;
    ui.editorTabButtons.forEach((btn) => {
      const active = btn.getAttribute('data-editor-tab') === state.editorTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const showOutput = state.editorTab === 'output';
    ui.scoreView.hidden = showOutput;
    ui.consoleView.hidden = !showOutput;
    if (showOutput) {
      renderOutput();
      ui.consoleList.scrollTop = ui.consoleList.scrollHeight;
    } else if (editor) {
      window.requestAnimationFrame(() => { if (editor) { editor.refresh(); } });
    }
  }

  function uniqueSnippetVar(prefix) {
    const code = editor.getValue();
    for (let i = 1; i < 10000; i++) {
      const name = prefix + i;
      if (!new RegExp('\\b' + name + '\\b').test(code)) return name;
    }
    return prefix + Date.now();
  }

  function appendSnippet(kind) {
    if (!editor) return;
    const defs = {
      track: function () {
        const v = uniqueSnippetVar('voice');
        return '// A new electric-piano voice\nconst ' + v + ' = track("Voice", "epiano", { gain: 0.45, pan: -10, reverb: 0.3, delay: 0.15 });\n' +
          v + '.note("C4", 0, 1, 0.7);\n' +
          v + '.chord("Fmaj7", 4, 4, { octave: 3, strum: 0.02 });\n';
      },
      beat: function () {
        const v = uniqueSnippetVar('beat');
        return '// A loose drum pattern\nconst ' + v + ' = track("Beat", "drumkit", { gain: 0.78, reverb: 0.1 });\n' +
          v + '.steps("k...s...k...s...", { start: 0, repeat: 2, step: 0.25 });\n';
      },
      air: function () {
        const v = uniqueSnippetVar('air');
        return '// Weather / room tone\nconst ' + v + ' = track("Air", "ambient", { gain: 0.34, reverb: 0.3 });\n' +
          v + '.ambient("rain", 0, bars(8), { gain: 0.45, fade: [2, 3] });\n';
      },
      chord: function () {
        const v = uniqueSnippetVar('chords');
        return '// A small chord bed\nconst ' + v + ' = track("Chords", "epiano", { gain: 0.42, pan: 14, reverb: 0.35 });\n' +
          v + '.chord("Cm9", 0, 4, { octave: 3, strum: 0.02 });\n' +
          v + '.chord("Fm9", 4, 4, { octave: 3, strum: 0.02 });\n';
      }
    };
    const make = defs[kind];
    if (!make) return;
    const code = editor.getValue();
    const atEnd = code.length;
    const prefix = code.trim().length === 0 ? '' : (code.endsWith('\n') ? '\n' : '\n\n');
    editor.textarea.focus();
    editor.textarea.setSelectionRange(atEnd, atEnd);
    editor.insertAtCursor(prefix + make());
    editor.textarea.scrollTop = editor.textarea.scrollHeight;
    if (editor.refresh) editor.refresh();
    editor.textarea.focus();
    if (stage) stage.resize();
  }

  // ---------------------------------------------------------------------------
  // Home
  // ---------------------------------------------------------------------------

  function escapeDemoColor(color, fallback) {
    return safeCssColor(color, fallback);
  }

  function wavePathForDemo(demo) {
    const rnd = Core.mulberry32(Core.hashString(demo.id + '·wave'));
    const points = [];
    const count = 38;
    for (let i = 0; i <= count; i++) {
      const x = (i / count) * 240;
      const env = Math.sin(Math.PI * (i / count));
      const y = 36 + Math.sin(i * 0.62 + 0.8) * (4 + env * 7) + (rnd() * 2 - 1) * (3 + env * 11);
      points.push([x, clamp(y, 7, 55)]);
    }
    let d = 'M' + points[0][0].toFixed(2) + ',' + points[0][1].toFixed(2);
    for (let i = 1; i < points.length; i++) d += ' L' + points[i][0].toFixed(2) + ',' + points[i][1].toFixed(2);
    return d;
  }

  function buildHomeCards() {
    const html = state.demos.map((demo, index) => {
      const colors = (demo.colors || ['#ff8a6b', '#ffd166', '#1b1b22', '#0c0e12']).map((c, i) => escapeDemoColor(c, i === 0 ? '#ff8a6b' : i === 1 ? '#ffd166' : i === 2 ? '#1b1b22' : '#0c0e12'));
      const waveId = 'wv-' + String(demo.id).replace(/[^a-zA-Z0-9_-]/g, '');
      const areaId = 'wa-' + String(demo.id).replace(/[^a-zA-Z0-9_-]/g, '');
      const line = wavePathForDemo(demo);
      const area = line + ' L240,60 L0,60 Z';
      const genre = escapeHtml(demo.genre || 'Session');
      const bpm = demo.id === 'blank' ? '＋<small>NEW</small>' : escapeHtml(demo.bpm) + '<small>BPM</small>';
      return '<button class="demo-card" type="button" data-demo-id="' + escapeHtml(demo.id) + '" aria-label="打开 ' + escapeHtml(demo.title) + '">' +
        '<div class="demo-art' + (demo.id === 'blank' ? ' is-blank' : '') + '" style="--c1:' + colors[0] + ';--c2:' + colors[1] + ';--c3:' + colors[2] + ';--c4:' + colors[3] + '">' +
          '<svg class="art-wave" viewBox="0 0 240 60" preserveAspectRatio="none" aria-hidden="true">' +
            '<defs>' +
              '<linearGradient id="' + waveId + '" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffffff" stop-opacity=".58"/><stop offset="1" stop-color="#ffffff" stop-opacity=".12"/></linearGradient>' +
              '<linearGradient id="' + areaId + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".18"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>' +
            '</defs>' +
            '<path d="' + area + '" fill="url(#' + areaId + ')"></path>' +
            '<path d="' + line + '" fill="none" stroke="url(#' + waveId + ')" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>' +
          '</svg>' +
          '<div class="art-meta"><span class="art-index">' + String(index + 1).padStart(2, '0') + '</span><span>' + genre + '</span></div>' +
          '<div class="art-bpm">' + bpm + '</div>' +
        '</div>' +
        '<div class="demo-info">' +
          '<div class="demo-title">' + escapeHtml(demo.title) + '<span class="arrow">↗</span></div>' +
          '<div class="demo-genre">' + escapeHtml(demo.bars) + ' BARS · ' + escapeHtml(demo.key) + '</div>' +
          '<p class="demo-desc">' + escapeHtml(demo.description || '') + '</p>' +
        '</div>' +
      '</button>';
    }).join('');
    ui.demoGrid.innerHTML = html;
  }

  function buildHeroSignal() {
    if (!ui || !ui.heroSignal) return;
    const rnd = Core.mulberry32(7331);
    let html = '';
    for (let i = 0; i < 46; i++) {
      const h = 14 + rnd() * 82;
      const d = (rnd() * 1.8).toFixed(2);
      html += '<span style="--h:' + h.toFixed(1) + '%;--d:' + d + 's"></span>';
    }
    ui.heroSignal.innerHTML = html;
  }

  function updateHomeUI() {
    if (!ui) return;
    ui.btnResumeStudio.hidden = !state.entered;
    ui.btnHeroEnter.innerHTML = (state.entered ? '返回工作室' : '进入工作室') + ' <span class="arrow-inline">→</span>';
    if (state.entered) ui.btnHeroEnter.title = '回到当前工程';
    else ui.btnHeroEnter.title = '用当前示例进入工作室';
  }

  function openHome() {
    if (state.homeOpen) return;
    if (state.modalStack.length) return;
    state.focusBeforeHome = document.activeElement;
    const wasActive = state.playing || state.startingPlayback;
    state.homeResumePlayback = wasActive;
    if (wasActive) pausePlayback();
    else if (state.startingPlayback) state.playGeneration++;
    if (state.entered) saveSession();
    state.homeOpen = true;
    updateHomeUI();
    ui.home.classList.add('is-open');
    ui.app.setAttribute('aria-hidden', 'true');
    window.requestAnimationFrame(() => {
      try { ui.btnHeroEnter.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    });
  }

  function closeHomeHome(options) {
    const opts = options || {};
    const shouldResume = state.homeOpen && state.homeResumePlayback && opts.resume !== false;
    ui.home.classList.remove('is-open');
    state.homeOpen = false;
    state.homeResumePlayback = false;
    if (opts.enter !== false) state.entered = true;
    if (state.entered && opts.save !== false) saveSession();
    ui.app.setAttribute('aria-hidden', 'false');
    state.focusBeforeHome = null;
    updateHomeUI();
    window.requestAnimationFrame(() => {
      if (stage) stage.resize();
      try { ui.btnPlay.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      if (shouldResume) startPlaybackAt(state.currentBeat);
    });
  }

  function isCurrentDemoPristine(demo) {
    return state.entered && state.demoId === demo.id && editor.getValue() === demo.code;
  }

  function requestOpenDemo(demo) {
    if (!demo) return;
    if (isCurrentDemoPristine(demo)) {
      closeHomeHome({ resume: true, enter: true, save: true });
      return;
    }
    if (state.entered) {
      const ok = window.confirm('打开「' + demo.title + '」会替换当前代码、混音与播放进度。继续吗？');
      if (!ok) return;
    }
    loadDemo(demo);
  }

  function loadDemo(demo) {
    stopPlayback();
    cancelPlaybackForChange();
    state.homeResumePlayback = false;
    state.demoId = demo.id;
    state.entered = true;
    state.currentBeat = 0;
    state.selectedTrackId = null;
    state.automationParam = null;
    state.stageMode = 'arrange';
    state.loopEnabled = false;
    state.loopRegion = null;
    state.mix = { masterGain: undefined, channels: {} };
    editor.setValue(demo.code, { resetScroll: true });
    state.lastGoodCode = demo.code;
    state.outputLines = [];
    resetCompileError();
    clearOutput();
    const ok = compileNow({
      forceMixReset: true,
      resetView: true,
      clearOutput: true,
      resumeIfPlaying: false
    });
    if (!ok) {
      setCompileStatus('载入失败', 'error');
      return;
    }
    setStageMode('arrange', { noSave: true });
    setEditorTab('score');
    if (state.homeOpen) closeHomeHome({ resume: false, enter: true, save: false });
    else if (stage) stage.resize();
    saveSession();
    pushToast('已载入「' + demo.title + '」', 'ok', 2200);
    try { ui.btnPlay.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // Modals
  // ---------------------------------------------------------------------------

  function openModal(modal) {
    if (!modal) return;
    if (state.modalStack.indexOf(modal) !== -1) return;
    modal._rhylFocus = document.activeElement;
    state.modalStack.push(modal);
    modal.hidden = false;
    window.setTimeout(() => {
      const closeBtn = modal.querySelector('.modal-close');
      try { if (closeBtn) closeBtn.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }, 30);
  }

  function closeModal(modal) {
    if (!modal) return;
    const idx = state.modalStack.indexOf(modal);
    if (idx !== -1) state.modalStack.splice(idx, 1);
    modal.hidden = true;
    const back = modal._rhylFocus;
    modal._rhylFocus = null;
    if (state.modalStack.length) {
      const top = state.modalStack[state.modalStack.length - 1];
      const closeBtn = top.querySelector('.modal-close');
      try { if (closeBtn) closeBtn.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    } else if (back && document.contains(back)) {
      try { back.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
  }

  function closeAllModals() {
    while (state.modalStack.length) closeModal(state.modalStack[state.modalStack.length - 1]);
  }

  function buildGuideTabs() {
    const tabs = Guide.tabs || [];
    ui.guideTabs.innerHTML = tabs.map((tab) =>
      '<button class="guide-tab" type="button" role="tab" data-guide-tab="' + escapeHtml(tab.id) + '">' + escapeHtml(tab.label) + '</button>'
    ).join('');
  }

  function renderGuide(tabId) {
    const tabs = Guide.tabs || [];
    let tab = tabs.find((t) => t.id === tabId) || tabs[0];
    if (!tab) return;
    state.guideTab = tab.id;
    Array.prototype.forEach.call(ui.guideTabs.children, (btn) => {
      const active = btn.getAttribute('data-guide-tab') === tab.id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    ui.guideContent.innerHTML =
      '<h2 class="guide-title">' + escapeHtml(tab.title || '') + '</h2>' +
      '<p class="guide-subtitle">' + escapeHtml(tab.subtitle || '') + '</p>' +
      (tab.html || '');
    ui.guideContent.scrollTop = 0;
    $$('#guideContent .guide-code pre code').forEach((code) => {
      try { code.innerHTML = window.RhylEditor.highlightJs(code.textContent || ''); } catch (e) { /* ignore */ }
    });
  }

  function openGuide(tabId) {
    buildGuideTabs();
    renderGuide(tabId || state.guideTab || 'language');
    openModal(ui.guideModal);
  }

  function updateWavModalSummary() {
    const score = state.score;
    if (!score) return;
    const seconds = score.totalBeats * 60 / score.bpm;
    const exact = 0.05 + seconds + 3.0;
    ui.wavSummaryTitle.textContent = score.title || 'Untitled Score';
    ui.wavSummaryMeta.textContent = score.bpm + ' BPM · ' + score.meter[0] + '/' + score.meter[1] + ' · ' + score.key + ' · ' + score.bars + ' bars';
    ui.wavSummaryLength.textContent = formatSeconds(exact);
    ui.wavSummaryTracks.textContent = score.tracks.length + ' tracks';
    ui.btnRenderWav.disabled = !eventCount(score);
    ui.wavProgress.hidden = true;
    ui.btnRenderWav.textContent = 'Render & Download';
  }

  function openWavModal() {
    if (!state.score) return;
    if (!eventCount(state.score)) {
      pushToast('当前工程还没有可渲染的声音。', 'warn', 2500);
      return;
    }
    updateWavModalSummary();
    openModal(ui.wavModal);
  }

  function openMidiModal() {
    if (!state.score) return;
    openModal(ui.midiModal);
  }

  function closeModalById(id) {
    const modal = $(id);
    if (modal) closeModal(modal);
  }

  async function renderWavNow() {
    if (state.renderingWav || !state.score) return;
    const notes = eventCount(state.score);
    if (!notes) {
      pushToast('当前工程还没有可渲染的声音。', 'warn', 2500);
      return;
    }
    const sampleRate = Number(ui.wavRate.value) || 44100;
    state.renderingWav = true;
    ui.btnRenderWav.disabled = true;
    ui.wavProgress.hidden = false;
    ui.wavProgressText.textContent = '正在离线渲染…';
    ui.wavModal.setAttribute('aria-busy', 'true');
    await new Promise((resolve) => window.setTimeout(resolve, 40));
    try {
      const result = await AudioEngine.renderWav(state.score, state.mix, {
        sampleRate: sampleRate,
        tailSeconds: 3.0,
        leadSeconds: 0.05
      });
      if (!result || !result.blob) throw new Error('无法创建 WAV 文件');
      const filename = slugFilename(state.score.title || 'rhylead') + '-Rhylead.wav';
      triggerDownload(result.blob, filename);
      ui.wavProgress.hidden = true;
      closeModal(ui.wavModal);
      pushToast('WAV 已生成 · ' + formatSeconds(result.seconds) + ' · ' + formatBytes(result.bytes.length), 'ok', 2800);
    } catch (err) {
      ui.wavProgress.hidden = true;
      ui.btnRenderWav.disabled = false;
      ui.btnRenderWav.textContent = 'Render & Download';
      pushToast('渲染失败：' + (err && err.message ? err.message : 'audio error'), 'err', 4600);
      pushOutput('WAV 渲染失败 · ' + (err && err.message ? err.message : String(err)), 'error');
    } finally {
      state.renderingWav = false;
      ui.wavModal.removeAttribute('aria-busy');
    }
  }

  // ---------------------------------------------------------------------------
  // MIDI
  // ---------------------------------------------------------------------------

  function exportMidiNow() {
    if (!state.score) return;
    let noteCount = 0;
    state.score.tracks.forEach((t) => {
      (t.notes || []).forEach((n) => { if (n.kind === 'note' || n.kind === 'drum') noteCount++; });
    });
    if (!noteCount) {
      pushToast('没有可导出的音符；环境层不写入 MIDI。', 'warn', 3000);
      return;
    }
    try {
      const bytes = Midi.encodeMidi(state.score, state.mix);
      const blob = new Blob([bytes], { type: 'audio/midi' });
      const filename = slugFilename(state.score.title || 'rhylead') + '-Rhylead.mid';
      triggerDownload(blob, filename);
      if (ui.midiModal && !ui.midiModal.hidden) closeModal(ui.midiModal);
      pushToast('MIDI 已生成 · ' + eventCount(state.score) + ' 事件 · ' + formatBytes(bytes.length), 'ok', 2400);
    } catch (err) {
      pushToast('MIDI 导出失败：' + (err && err.message ? err.message : 'midi error'), 'err', 4000);
      pushOutput('MIDI 导出失败 · ' + (err && err.message ? err.message : String(err)), 'error');
    }
  }

  function requestMidiImport() {
    if (state.entered) {
      const ok = window.confirm('导入 MIDI 会作为新工程替换当前编辑区、混音与播放进度。继续选择文件吗？');
      if (!ok) return;
    }
    ui.midiFileInput.value = '';
    ui.midiFileInput.click();
  }

  async function handleMidiFile(file) {
    if (!file || state.midiImporting) return;
    state.midiImporting = true;
    ui.btnImportMidi.disabled = true;
    try {
      const buffer = await file.arrayBuffer();
      const parsed = Midi.parseMidi(buffer);
      const generated = Midi.midiToCode(parsed, file.name);
      let score;
      try {
        score = Compiler.compileSource(generated.code);
      } catch (err) {
        throw new Error('生成的乐谱无法通过编译：' + (err && err.message ? err.message : err));
      }
      stopPlayback();
      cancelPlaybackForChange();
      state.homeResumePlayback = false;
      state.demoId = null;
      state.entered = true;
      state.currentBeat = 0;
      state.selectedTrackId = null;
      state.automationParam = null;
      state.stageMode = 'arrange';
      state.loopEnabled = false;
      state.loopRegion = null;
      state.mix = { masterGain: undefined, channels: {} };
      state.outputLines = [];
      editor.setValue(generated.code, { resetScroll: true });
      state.lastGoodCode = generated.code;
      resetCompileError();
      clearOutput();
      installScore(score, { forceMixReset: true, resetView: true });
      state.score = score;
      state.lastGoodCode = generated.code;
      resetCompileError();
      setCompileStatus('已导入 MIDI', 'ok', generated.tracks + ' 轨 · ' + generated.notes + ' 音符');
      appendCompileOutput(score, ['导入：' + file.name]);
      setStageMode('arrange', { noSave: true });
      setEditorTab('score');
      if (ui.midiModal && !ui.midiModal.hidden) closeModal(ui.midiModal);
      if (state.homeOpen) closeHomeHome({ resume: false, enter: true, save: false });
      saveSession();
      pushToast('已导入「' + generated.title + '」 · ' + generated.tracks + ' 轨 · ' + generated.notes + ' 音符', 'ok', 3200);
    } catch (err) {
      pushToast('MIDI 导入失败：' + (err && err.message ? err.message : 'midi error'), 'err', 4600);
      pushOutput('MIDI 导入失败 · ' + (err && err.message ? err.message : String(err)), 'error');
    } finally {
      state.midiImporting = false;
      ui.btnImportMidi.disabled = false;
      ui.midiFileInput.value = '';
    }
  }

  // ---------------------------------------------------------------------------
  // Web MIDI input
  // ---------------------------------------------------------------------------

  function setMidiInfo() {
    if (!ui) return;
    const count = state.midiDevices.length;
    ui.midiInfo.textContent = state.midiEnabled
      ? 'MIDI IN: ' + (count ? count + ' device' + (count === 1 ? '' : 's') : 'waiting')
      : 'MIDI IN: off';
    ui.btnMidiIn.textContent = state.midiEnabled ? 'MIDI IN · ON' : 'MIDI IN';
  }

  function detachMidiInputs() {
    state.midiDevices.forEach((input) => {
      try { input.onmidimessage = null; } catch (e) { /* ignore */ }
    });
  }

  function attachMidiInputs(access) {
    const inputs = [];
    if (access && access.inputs) {
      access.inputs.forEach((input) => inputs.push(input));
    }
    state.midiDevices = inputs;
    inputs.forEach((input) => {
      input.onmidimessage = onMidiMessage;
    });
    setMidiInfo();
  }

  async function toggleMidiInput() {
    if (state.midiStarting) return;
    if (state.midiEnabled) {
      state.midiEnabled = false;
      detachMidiInputs();
      state.midiDevices = [];
      setMidiInfo();
      pushToast('MIDI 输入已关闭', 'info', 1800);
      return;
    }
    if (!navigator.requestMIDIAccess) {
      pushToast('此浏览器/上下文不支持 Web MIDI。请使用 localhost/HTTPS，或改用电脑键盘演奏。', 'warn', 4200);
      return;
    }
    state.midiStarting = true;
    ui.btnMidiIn.disabled = true;
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      state.midiAccess = access;
      state.midiEnabled = true;
      attachMidiInputs(access);
      if (!state.midiDevices.length) pushToast('已开启 MIDI 输入；目前没有发现设备。', 'warn', 2600);
      else pushToast('MIDI 输入已连接 · ' + state.midiDevices.length + ' 个设备', 'ok', 2400);
      try {
        access.onstatechange = () => {
          if (state.midiEnabled) attachMidiInputs(access);
        };
      } catch (e) { /* ignore */ }
      getOrCreateAudio();
    } catch (err) {
      state.midiEnabled = false;
      state.midiDevices = [];
      setMidiInfo();
      pushToast('无法开启 MIDI 输入：' + (err && err.message ? err.message : 'permission denied'), 'err', 4200);
    } finally {
      state.midiStarting = false;
      ui.btnMidiIn.disabled = false;
    }
  }

  function onMidiMessage(event) {
    const data = event.data;
    if (!data || data.length < 2) return;
    const status = data[0] & 0xF0;
    if (status !== 0x90) return;
    const midi = data[1];
    const velocity = (data[2] || 0) / 127;
    if (!velocity) return;
    const track = selectedTrack();
    if (!track) return;
    if (track.engine === 'ambient') return;
    const audition = getAudition(track.id);
    if (!audition) return;
    try {
      audition.playNote(midi, Math.max(0.35, velocity), Synth.auditionDuration(track));
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // Keybed
  // ---------------------------------------------------------------------------

  function closeKeybed() {
    state.keybedOpen = false;
    if (ui) {
      ui.keybed.hidden = true;
      ui.keybed.innerHTML = '';
      ui.btnKeybed.classList.remove('is-active');
      ui.btnKeybed.setAttribute('aria-pressed', 'false');
    }
  }

  function openKeybed() {
    state.keybedOpen = true;
    if (ui) {
      ui.btnKeybed.classList.add('is-active');
      ui.btnKeybed.setAttribute('aria-pressed', 'true');
    }
    renderKeybed();
  }

  function toggleKeybed() {
    if (state.keybedOpen) closeKeybed(); else openKeybed();
  }

  function keybedHeader(track, octaveControls) {
    const label = track ? '<b>' + escapeHtml(track.name) + '</b> · ' + escapeHtml(track.label || track.instrument) : '未选择轨道';
    return '<div class="keybed-head"><div class="keybed-label">LIVE · ' + label + '</div><div class="keybed-actions">' +
      (octaveControls || '') +
      '<button class="keybed-close" type="button" data-key-action="close" aria-label="收起演奏键盘">×</button>' +
      '</div></div>';
  }

  function renderKeybed() {
    if (!ui) return;
    if (!state.keybedOpen) {
      closeKeybed();
      return;
    }
    ui.keybed.hidden = false;
    const track = selectedTrack();
    if (!track) {
      ui.keybed.innerHTML = keybedHeader(null) + '<div class="keybed-info">先选择一条轨道。</div>';
      return;
    }
    const engine = track.engine;
    if (engine === 'ambient') {
      const types = (Compiler.AMBIENT_TYPES || Object.keys(AMBIENT_LABELS));
      const pads = types.map((type, i) =>
        '<button class="pad" type="button" data-pad-value="' + escapeHtml(type) + '" title="' + escapeHtml(AMBIENT_LABELS[type] || type) + '">' +
          '<span class="pad-swatch" style="background:' + (AMBIENT_COLORS[type] || trackColor(track)) + '"></span>' +
          '<span>' + escapeHtml(AMBIENT_LABELS[type] || type) + '</span>' +
          '<span class="pad-key">' + (PAD_KEYS[i] || '') + '</span>' +
        '</button>'
      ).join('');
      ui.keybed.innerHTML = keybedHeader(track) +
        '<div class="pad-grid is-four">' + pads + '</div>' +
        '<div class="keybed-info">电脑键盘 1–8 可触发环境层，点击空白轨道可换轨道。</div>';
      return;
    }
    if (engine === 'drumkit') {
      const pads = Core.DRUM_ORDER.map((sound, i) => {
        const info = Core.DRUM_INFO[sound];
        return '<button class="pad" type="button" data-pad-value="' + escapeHtml(sound) + '" title="' + escapeHtml(info.label) + '">' +
          '<span class="pad-swatch" style="background:' + info.color + '"></span>' +
          '<span>' + escapeHtml(info.label) + '</span>' +
          '<span class="pad-key">' + (PAD_KEYS[i] || '') + '</span>' +
        '</button>';
      }).join('');
      ui.keybed.innerHTML = keybedHeader(track) +
        '<div class="pad-grid">' + pads + '</div>' +
        '<div class="keybed-info">电脑键盘 1–9、0 对应这十件打击乐。</div>';
      return;
    }

    const octave = clamp(Math.round(state.keybedOctave), 1, 6);
    state.keybedOctave = octave;
    const startMidi = 12 * (octave + 1);
    const endMidi = startMidi + 24;
    const whiteMidis = [];
    const blackMidis = [];
    for (let m = startMidi; m <= endMidi; m++) {
      if ([1, 3, 6, 8, 10].indexOf(((m % 12) + 12) % 12) === -1) whiteMidis.push(m);
      else blackMidis.push(m);
    }
    const whiteCount = whiteMidis.length;
    const blackWidth = 4.6;
    const whiteHtml = whiteMidis.map((m) => {
      const name = Core.midiToNote(m);
      return '<button class="piano-key white" type="button" data-midi="' + m + '" aria-label="' + name + '"><span>' + name + '</span></button>';
    }).join('');
    const blackHtml = blackMidis.map((m) => {
      const before = whiteMidis.filter((w) => w < m).length;
      const left = (before / whiteCount) * 100 - blackWidth / 2;
      const name = Core.midiToNote(m);
      return '<button class="piano-key black" type="button" data-midi="' + m + '" style="left:' + left.toFixed(3) + '%" aria-label="' + name + '"></button>';
    }).join('');
    const octaveControls =
      '<div class="keybed-oct"><button class="oct-btn" type="button" data-key-action="oct-down" aria-label="降低八度">−</button>' +
      '<span>C' + octave + '–C' + (octave + 2) + '</span>' +
      '<button class="oct-btn" type="button" data-key-action="oct-up" aria-label="升高八度">+</button></div>';
    ui.keybed.innerHTML = keybedHeader(track, octaveControls) +
      '<div class="piano-scroll"><div class="piano">' + whiteHtml + blackHtml + '</div></div>' +
      '<div class="keybed-info">电脑键盘 A W S E D F T G Y H U J K O L P ; \' · 点击琴键直接试听</div>';
  }

  function flashKeybedElement(el) {
    if (!el) return;
    el.classList.add('is-down');
    window.setTimeout(() => { el.classList.remove('is-down'); }, 150);
  }

  function triggerKeybedMidi(midi, fromElement) {
    const track = selectedTrack();
    if (!track || track.engine === 'ambient' || track.engine === 'drumkit') return;
    const audition = getAudition(track.id);
    if (!audition) return;
    try {
      audition.playNote(midi, 0.86, Synth.auditionDuration(track));
      flashKeybedElement(fromElement);
    } catch (err) {
      pushToast('演奏失败：' + (err && err.message ? err.message : 'audio error'), 'err', 3000);
    }
  }

  function triggerKeybedPad(value, fromElement) {
    const track = selectedTrack();
    if (!track) return;
    const audition = getAudition(track.id);
    if (!audition) return;
    try {
      if (track.engine === 'drumkit') audition.playDrum(value, 0.86);
      else if (track.engine === 'ambient') audition.playAmbient(value, 2.4);
      else if (Core.resolveDrum(value)) audition.playDrum(value, 0.86);
      flashKeybedElement(fromElement);
    } catch (err) {
      pushToast('演奏失败：' + (err && err.message ? err.message : 'audio error'), 'err', 3000);
    }
  }

  function handleKeybedClick(event) {
    const actionBtn = event.target.closest('[data-key-action]');
    if (actionBtn) {
      const action = actionBtn.getAttribute('data-key-action');
      if (action === 'close') closeKeybed();
      else if (action === 'oct-up') { state.keybedOctave = clamp(state.keybedOctave + 1, 1, 6); renderKeybed(); scheduleSave(); }
      else if (action === 'oct-down') { state.keybedOctave = clamp(state.keybedOctave - 1, 1, 6); renderKeybed(); scheduleSave(); }
      return;
    }
    if (event.detail === 0) {
      const midiEl = event.target.closest('[data-midi]');
      if (midiEl) { triggerKeybedMidi(Number(midiEl.getAttribute('data-midi')), midiEl); return; }
      const padEl = event.target.closest('[data-pad-value]');
      if (padEl) triggerKeybedPad(padEl.getAttribute('data-pad-value'), padEl);
    }
  }

  function handleKeybedPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    const pianoKey = event.target.closest('[data-midi]');
    if (pianoKey) {
      triggerKeybedMidi(Number(pianoKey.getAttribute('data-midi')), pianoKey);
      return;
    }
    const pad = event.target.closest('[data-pad-value]');
    if (pad) triggerKeybedPad(pad.getAttribute('data-pad-value'), pad);
  }

  function handleKeybedKeyboard(event) {
    if (!state.keybedOpen) return false;
    if (event.metaKey || event.ctrlKey || event.altKey) return false;
    if (event.repeat) return false;
    const track = selectedTrack();
    if (!track) return false;
    if (track.engine === 'drumkit' || track.engine === 'ambient') {
      const idx = PAD_KEYS.indexOf(event.key);
      if (idx === -1) return false;
      const values = track.engine === 'drumkit' ? Core.DRUM_ORDER : (Compiler.AMBIENT_TYPES || Object.keys(AMBIENT_LABELS));
      const value = values[idx];
      if (!value) return false;
      event.preventDefault();
      const sel = '[data-pad-value="' + value.replace(/"/g, '\\"') + '"]';
      triggerKeybedPad(value, document.querySelector('#keybed ' + sel));
      return true;
    }
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const offset = KEYBOARD_NOTES[key];
    if (offset === undefined) return false;
    event.preventDefault();
    const midi = 12 * (state.keybedOctave + 1) + offset;
    triggerKeybedMidi(midi, document.querySelector('#keybed [data-midi="' + midi + '"]'));
    return true;
  }

  // ---------------------------------------------------------------------------
  // Keyboard shortcuts
  // ---------------------------------------------------------------------------

  function isTypingTarget(target) {
    if (!(target instanceof Element)) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const type = (target.getAttribute('type') || 'text').toLowerCase();
      return ['text', 'search', 'email', 'url', 'tel', 'password', 'number'].indexOf(type) !== -1;
    }
    return false;
  }

  function isInteractiveTarget(target) {
    if (!(target instanceof Element)) return false;
    return !!target.closest('button, a, input, select, textarea, [contenteditable="true"]');
  }

  function handleGlobalKeydown(event) {
    if (state.modalStack.length) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeModal(state.modalStack[state.modalStack.length - 1]);
      }
      return;
    }
    if (state.homeOpen) {
      if (event.key === 'Escape' && state.entered) {
        event.preventDefault();
        closeHomeHome({ resume: true, enter: true, save: true });
      }
      return;
    }
    if (event.key === 'Escape') {
      if (state.keybedOpen) {
        event.preventDefault();
        closeKeybed();
      }
      return;
    }
    if (isTypingTarget(event.target)) return;

    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      compileNow();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      compileAndSave();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    if (handleKeybedKeyboard(event)) return;

    if (event.repeat) return;

    if (event.key === ' ') {
      if (isInteractiveTarget(event.target)) return;
      event.preventDefault();
      togglePlayback();
      return;
    }
    if (event.key === 'l' || event.key === 'L') {
      event.preventDefault();
      toggleLoop();
      return;
    }
    if (event.key === '?') {
      event.preventDefault();
      openGuide('language');
    }
  }

  function compileAndSave() {
    if (!editor) return;
    const before = state.lastGoodCode;
    const ok = compileNow();
    const saved = saveSession();
    if (ok && saved) pushToast('已编译并保存到本机', 'ok', 1600);
    else if (!ok) pushToast('草稿已保存，但编译仍有错误', 'warn', 2400);
    void before;
  }

  // ---------------------------------------------------------------------------
  // Event binding
  // ---------------------------------------------------------------------------

  function bindEvents() {
    ui.btnHome.addEventListener('click', openHome);
    ui.btnPlay.addEventListener('click', togglePlayback);
    ui.btnStop.addEventListener('click', stopPlayback);
    ui.btnSkipBack.addEventListener('click', skipToStart);
    ui.btnLoop.addEventListener('click', toggleLoop);
    ui.btnRun.addEventListener('click', () => compileNow());
    ui.btnWav.addEventListener('click', openWavModal);
    ui.btnMidi.addEventListener('click', openMidiModal);
    ui.btnGuide.addEventListener('click', () => openGuide('language'));
    ui.btnClearConsole.addEventListener('click', clearOutput);
    ui.btnKeybed.addEventListener('click', toggleKeybed);

    ui.editorTabButtons.forEach((btn) => {
      btn.addEventListener('click', () => setEditorTab(btn.getAttribute('data-editor-tab')));
    });
    ui.stageTabButtons.forEach((btn) => {
      btn.addEventListener('click', () => setStageMode(btn.getAttribute('data-stage-view')));
    });
    ui.automationParamSelect.addEventListener('change', () => setAutomationParam(ui.automationParamSelect.value));

    ui.quickButtons.forEach((btn) => {
      btn.addEventListener('click', () => appendSnippet(btn.getAttribute('data-insert')));
    });
    ui.autoRunToggle.addEventListener('change', () => {
      state.autoRun = !!ui.autoRunToggle.checked;
      scheduleSave();
      if (state.autoRun && state.entered) {
        if (state.autoRunTimer) window.clearTimeout(state.autoRunTimer);
        state.autoRunTimer = window.setTimeout(() => {
          state.autoRunTimer = null;
          if (!state.homeOpen) compileNow({ auto: true });
        }, 300);
      }
    });

    ui.btnZoomIn.addEventListener('click', () => stage.zoomIn());
    ui.btnZoomOut.addEventListener('click', () => stage.zoomOut());
    ui.btnZoomFit.addEventListener('click', () => stage.zoomFit());

    ui.compileError.addEventListener('click', () => {
      const line = Number(ui.compileError.dataset.line);
      if (line) {
        setEditorTab('score');
        if (editor) editor.focusLine(line);
      } else {
        setEditorTab('output');
      }
    });

    ui.mixerStrips.addEventListener('click', (event) => {
      const button = event.target.closest('[data-action]');
      if (!button) return;
      const strip = button.closest('.strip');
      if (!strip) return;
      const id = strip.getAttribute('data-track-id');
      const action = button.getAttribute('data-action');
      if (action === 'select') {
        selectTrack(id);
      } else if (action === 'mute') {
        const ch = state.mix.channels[id];
        if (ch) patchChannel(id, { mute: !ch.mute });
      } else if (action === 'solo') {
        const ch = state.mix.channels[id];
        if (ch) patchChannel(id, { solo: !ch.solo });
      }
    });
    ui.mixerStrips.addEventListener('input', (event) => {
      const input = event.target.closest('.strip-fader');
      if (!input) return;
      const strip = input.closest('.strip');
      if (!strip) return;
      const id = strip.getAttribute('data-track-id');
      patchChannel(id, { gain: Number(input.value) / 100 });
    });
    ui.mixerStrips.addEventListener('change', (event) => {
      const input = event.target.closest('.strip-fader');
      if (input) { input.title = Math.round(Number(input.value)) + '%'; }
    });

    ui.masterGain.addEventListener('input', () => {
      const gain = clamp(Number(ui.masterGain.value) / 100, 0, 1.5);
      state.mix.masterGain = gain;
      ui.masterGainValue.textContent = gain.toFixed(2);
      applyMixToAudio();
      scheduleSave();
    });
    ui.btnResetMix.addEventListener('click', resetMixAll);
    ui.btnToggleMixer.addEventListener('click', toggleMixerCollapsed);
    ui.btnResetChannel.addEventListener('click', resetSelectedChannel);
    ui.btnAudition.addEventListener('click', previewSelectedTrack);

    [
      { el: ui.inspPan, read: () => Number(ui.inspPan.value) / 100, key: 'pan' },
      { el: ui.inspReverb, read: () => Number(ui.inspReverb.value) / 100, key: 'reverb' },
      { el: ui.inspDelay, read: () => Number(ui.inspDelay.value) / 100, key: 'delay' },
      { el: ui.inspDrive, read: () => Number(ui.inspDrive.value) / 100, key: 'drive' }
    ].forEach((ctrl) => {
      ctrl.el.addEventListener('input', () => {
        if (!state.selectedTrackId) return;
        patchChannel(state.selectedTrackId, { [ctrl.key]: ctrl.read() });
        syncInspectorControls();
      });
    });

    ui.btnMidiIn.addEventListener('click', toggleMidiInput);
    ui.btnShortcuts.addEventListener('click', () => openGuide('shortcuts'));
    ui.btnMidiIn.textContent = 'MIDI IN';
    setMidiInfo();

    ui.btnHeroEnter.addEventListener('click', () => closeHomeHome({ resume: true, enter: true, save: true }));
    ui.btnResumeStudio.addEventListener('click', () => closeHomeHome({ resume: true, enter: true, save: true }));
    ui.btnHeroGuide.addEventListener('click', () => openGuide('language'));
    ui.demoGrid.addEventListener('click', (event) => {
      const card = event.target.closest('[data-demo-id]');
      if (!card) return;
      const demo = state.demos.find((d) => d.id === card.getAttribute('data-demo-id'));
      if (demo) requestOpenDemo(demo);
    });

    ui.guideTabs.addEventListener('click', (event) => {
      const tab = event.target.closest('[data-guide-tab]');
      if (tab) renderGuide(tab.getAttribute('data-guide-tab'));
    });
    ui.guideContent.addEventListener('click', async (event) => {
      const btn = event.target.closest('.copy-code');
      if (!btn) return;
      const pre = btn.parentElement ? btn.parentElement.querySelector('pre code') : null;
      if (!pre) return;
      const text = pre.textContent || '';
      const ok = await copyText(text);
      if (ok) {
        const old = btn.textContent;
        btn.textContent = '已复制';
        window.setTimeout(() => { btn.textContent = old || '复制'; }, 1400);
      } else {
        pushToast('复制失败，请手动选择代码。', 'warn', 2200);
      }
    });

    ui.btnRenderWav.addEventListener('click', renderWavNow);
    ui.btnExportMidi.addEventListener('click', exportMidiNow);
    ui.btnImportMidi.addEventListener('click', requestMidiImport);
    ui.midiFileInput.addEventListener('change', () => {
      const file = ui.midiFileInput.files && ui.midiFileInput.files[0];
      if (file) handleMidiFile(file);
    });

    ui.keybed.addEventListener('pointerdown', handleKeybedPointerDown);
    ui.keybed.addEventListener('click', handleKeybedClick);

    document.addEventListener('click', (event) => {
      const closer = event.target.closest('[data-close-modal]');
      if (closer) {
        const modal = closer.closest('.modal');
        if (modal) closeModal(modal);
      }
    });

    document.addEventListener('pointerup', (event) => {
      const control = event.target.closest('input[type="range"], input[type="checkbox"], input[type="radio"], button');
      const autoLabel = !control ? event.target.closest('label.auto-toggle') : null;
      const el = control || (autoLabel ? autoLabel.querySelector('input') : null);
      if (!el || !el.focus) return;
      window.setTimeout(() => {
        try { if (document.activeElement === el) el.blur(); } catch (e) { /* ignore */ }
      }, 0);
    });

    window.addEventListener('keydown', handleGlobalKeydown);
    window.addEventListener('beforeunload', () => {
      if (state.entered) saveSession();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && state.entered) saveSession();
    });
  }

  function resetMixAll() {
    if (!state.score) return;
    if (!window.confirm('将所有推子、声像、发送、染色与主音量恢复为代码中的初始值？')) return;
    reconcileMix(state.score, true);
    applyMixToAudio();
    renderMixer();
    updateInspector();
    syncMasterUI();
    saveSession();
    pushToast('已恢复代码中的混音', 'ok', 2000);
  }

  function resetSelectedChannel() {
    const track = selectedTrack();
    if (!track) return;
    state.mix.channels[track.id] = AudioEngine.defaultChannel(track);
    applyMixToAudio();
    renderMixer();
    updateInspector();
    saveSession();
    pushToast('通道已恢复为代码值', 'ok', 1800);
  }

  function toggleMixerCollapsed() {
    state.mixerCollapsed = !state.mixerCollapsed;
    applyMixerCollapsed();
    scheduleSave();
    window.requestAnimationFrame(() => { if (stage) stage.resize(); });
  }

  function applyMixerCollapsed() {
    if (!ui) return;
    ui.mixerPanel.classList.toggle('is-collapsed', !!state.mixerCollapsed);
    ui.btnToggleMixer.setAttribute('aria-expanded', state.mixerCollapsed ? 'false' : 'true');
    ui.btnToggleMixer.title = state.mixerCollapsed ? '展开混音台' : '收起混音台';
  }

  // ---------------------------------------------------------------------------
  // Boot / initial state
  // ---------------------------------------------------------------------------

  function  collectUI() {
    ui = {
      app: $('app'),
      home: $('home'),
      btnHome: $('btnHome'),
      btnSkipBack: $('btnSkipBack'),
      btnPlay: $('btnPlay'),
      playIcon: $('playIcon'),
      btnStop: $('btnStop'),
      btnLoop: $('btnLoop'),
      posBars: $('posBars'),
      posSec: $('posSec'),
      audioDot: $('audioDot'),
      projectTitleTop: $('projectTitleTop'),
      topBpm: $('topBpm'),
      btnWav: $('btnWav'),
      btnMidi: $('btnMidi'),
      btnGuide: $('btnGuide'),
      btnRun: $('btnRun'),

      editorTabButtons: $$('[data-editor-tab]'),
      outBadge: $('outBadge'),
      scoreView: $('scoreView'),
      consoleView: $('consoleView'),
      consoleList: $('consoleList'),
      btnClearConsole: $('btnClearConsole'),
      compileError: $('compileError'),
      compileErrorText: $('compileErrorText'),
      editorRoot: $('editorRoot'),
      editorGutter: $('editorGutter'),
      editorInput: $('editorInput'),
      editorHighlight: $('editorHighlight'),
      autoRunToggle: $('autoRunToggle'),
      quickButtons: $$('[data-insert]'),
      compileDot: $('compileDot'),
      compileStatus: $('compileStatus'),
      lineCol: $('lineCol'),

      stageTabButtons: $$('[data-stage-view]'),
      automationSelectWrap: $('automationSelectWrap'),
      automationParamSelect: $('automationParamSelect'),
      btnKeybed: $('btnKeybed'),
      btnZoomOut: $('btnZoomOut'),
      btnZoomFit: $('btnZoomFit'),
      zoomLabel: $('zoomLabel'),
      btnZoomIn: $('btnZoomIn'),
      stageEyebrow: $('stageEyebrow'),
      stageCrumb: $('stageCrumb'),
      stageHover: $('stageHover'),
      canvasWrap: $('canvasWrap'),
      stageCanvas: $('stageCanvas'),
      stageEmpty: $('stageEmpty'),
      stageEmptyTitle: $('stageEmptyTitle'),
      stageEmptyText: $('stageEmptyText'),
      stageTooltip: $('stageTooltip'),
      keybed: $('keybed'),
      stageHint: $('stageHint'),
      stageSelected: $('stageSelected'),
      selectedDot: $('selectedDot'),

      mixerPanel: $('mixerPanel'),
      mixerSub: $('mixerSub'),
      masterMeterFill: $('masterMeterFill'),
      masterGain: $('masterGain'),
      masterGainValue: $('masterGainValue'),
      btnResetMix: $('btnResetMix'),
      btnToggleMixer: $('btnToggleMixer'),
      mixerBody: $('mixerBody'),
      mixerStrips: $('mixerStrips'),
      channelInspector: $('channelInspector'),
      inspectorName: $('inspectorName'),
      inspectorInst: $('inspectorInst'),
      btnAudition: $('btnAudition'),
      inspPan: $('inspPan'),
      inspPanValue: $('inspPanValue'),
      inspReverb: $('inspReverb'),
      inspReverbValue: $('inspReverbValue'),
      inspDelay: $('inspDelay'),
      inspDelayValue: $('inspDelayValue'),
      inspDrive: $('inspDrive'),
      inspDriveValue: $('inspDriveValue'),
      btnResetChannel: $('btnResetChannel'),

      saveIndicator: $('saveIndicator'),
      audioInfo: $('audioInfo'),
      midiInfo: $('midiInfo'),
      btnMidiIn: $('btnMidiIn'),
      btnShortcuts: $('btnShortcuts'),

      btnResumeStudio: $('btnResumeStudio'),
      btnHeroEnter: $('btnHeroEnter'),
      btnHeroGuide: $('btnHeroGuide'),
      demoGrid: $('demoGrid'),
      heroSignal: $('heroSignal'),

      guideModal: $('guideModal'),
      guideTabs: $('guideTabs'),
      guideContent: $('guideContent'),
      wavModal: $('wavModal'),
      wavSummaryTitle: $('wavSummaryTitle'),
      wavSummaryMeta: $('wavSummaryMeta'),
      wavSummaryLength: $('wavSummaryLength'),
      wavSummaryTracks: $('wavSummaryTracks'),
      wavRate: $('wavRate'),
      wavProgress: $('wavProgress'),
      wavProgressText: $('wavProgressText'),
      btnRenderWav: $('btnRenderWav'),
      midiModal: $('midiModal'),
      btnExportMidi: $('btnExportMidi'),
      btnImportMidi: $('btnImportMidi'),
      midiFileInput: $('midiFileInput'),
      toastLayer: $('toastLayer')
    };
  }

  function applyStoredPreferences(saved) {
    if (!saved) return;
    state.autoRun = saved.autoRun === true;
    if (ui.autoRunToggle) ui.autoRunToggle.checked = state.autoRun;
    state.mixerCollapsed = saved.mixerCollapsed === true;
    applyMixerCollapsed();
    state.keybedOctave = clamp(Math.round(finite(saved.keybedOctave, 4)), 1, 6);
    const mode = saved.stageMode;
    if (mode === 'arrange' || mode === 'notes' || mode === 'automation') state.stageMode = mode;
    state.automationParam = typeof saved.automationParam === 'string' ? saved.automationParam : null;
    if (typeof saved.selectedTrackId === 'string') state.selectedTrackId = saved.selectedTrackId;
  }

  function restoreSavedSession(saved) {
    state.entered = true;
    state.homeOpen = false;
    state.homeResumePlayback = false;
    state.demoId = saved.demoId || null;
    state.mix = sanitizeSavedMix(saved.mix);
    applyStoredPreferences(saved);
    state.currentBeat = 0;
    let draft = saved.code;
    let draftError = null;
    let score = null;
    try {
      score = Compiler.compileSource(draft);
      state.lastGoodCode = draft;
    } catch (err) {
      draftError = err;
      const fallback = typeof saved.lastGoodCode === 'string' ? saved.lastGoodCode : '';
      if (fallback && fallback !== draft) {
        try {
          score = Compiler.compileSource(fallback);
          state.lastGoodCode = fallback;
        } catch (err2) {
          score = null;
        }
      }
    }
    if (!score) return false;
    editor.setValue(draft, { resetScroll: true });
    state.score = score;
    installScore(score, { forceMixReset: false, resetView: true });
    state.score = score;
    if (draftError) {
      showCompileError(draftError);
      appendCompileError(draftError);
    } else {
      resetCompileError();
      setCompileStatus('已恢复', 'ok', score.tracks.length + ' 轨 · ' + eventCount(score) + ' 事件');
    }
    state.outputLines = [];
    if (draftError) appendCompileError(draftError);
    appendCompileOutput(score);
    syncEditorTabsUI();
    updateHomeUI();
    setSaveIndicator('SAVED', false);
    return true;
  }

  function initDefaultPreview() {
    const demo = state.demos.find((d) => d.id === 'afterglow') || state.demos[0];
    if (!demo) {
      pushToast('No demo sessions were found.', 'err', 5000);
      return;
    }
    state.entered = false;
    state.homeOpen = true;
    state.homeResumePlayback = false;
    state.demoId = demo.id;
    state.currentBeat = 0;
    state.selectedTrackId = null;
    state.automationParam = null;
    state.stageMode = 'arrange';
    state.loopEnabled = false;
    state.loopRegion = null;
    state.mix = { masterGain: undefined, channels: {} };
    editor.setValue(demo.code, { resetScroll: true });
    state.lastGoodCode = demo.code;
    state.outputLines = [];
    resetCompileError();
    const ok = applyPreviewScore(demo);
    if (!ok) return;
    state.entered = false;
    setSaveIndicator('PREVIEW', false);
    updateHomeUI();
    syncEditorTabsUI();
    syncStageTabButtons();
  }

  function boot() {
    if (!Core || !Compiler || !Synth || !AudioEngine || !Midi) {
      const home = $('home');
      if (home) {
        home.classList.add('is-open');
        const title = $('btnHeroEnter');
        if (title) title.textContent = '引擎文件未加载完整';
      }
      return;
    }
    collectUI();
    buildHomeCards();
    buildHeroSignal();
    buildGuideTabs();

    editor = new window.RhylEditor.CodeEditor({
      textarea: ui.editorInput,
      highlight: ui.editorHighlight,
      gutter: ui.editorGutter,
      onChange: onEditorChanged,
      onCursor: onEditorCursor,
      onRun: function () { compileNow(); },
      onSave: function () { compileAndSave(); }
    });
    stage = new window.RhylStage.StageView({
      canvas: ui.stageCanvas,
      wrap: ui.canvasWrap,
      tooltip: ui.stageTooltip,
      onSelectTrack: selectTrack,
      onSeek: seekToBeat,
      onPreview: previewEvent,
      onHover: updateHoverReadout,
      onZoomChange: function (zoom, fit) {
        if (!ui) return;
        ui.zoomLabel.textContent = fit ? 'FIT' : Math.round(zoom * 100) + '%';
        ui.btnZoomFit.title = fit ? '已适配全曲' : '点击适配全曲';
      }
    });

    bindEvents();
    applyMixerCollapsed();
    setCompileStatus('准备就绪', 'idle');
    setSaveIndicator('DRAFT', false);

    let restored = false;
    const saved = readSavedSession();
    if (saved) restored = restoreSavedSession(saved);
    if (!restored) {
      if (saved) {
        pushToast('上次会话的代码无法编译，已打开 Afterglow 示例。', 'warn', 4200);
      }
      initDefaultPreview();
    } else {
      ui.home.classList.remove('is-open');
      ui.app.setAttribute('aria-hidden', 'false');
    }

    if (state.homeOpen) {
      ui.home.classList.add('is-open');
      ui.app.setAttribute('aria-hidden', 'true');
    } else {
      ui.home.classList.remove('is-open');
      ui.app.setAttribute('aria-hidden', 'false');
    }
    document.documentElement.classList.remove('show-home-first');
    ui.editorRoot.classList.remove('is-focused');
    ui.app.classList.add('is-ready');
    state.booted = true;

    window.requestAnimationFrame(() => {
      if (stage) {
        stage.resize();
        stage.setPlayhead(state.currentBeat);
      }
      updateTransportUI();
    });
    updateAudioInfoUI();
    syncMasterUI();
    updateInspector();
    renderOutput();

    // Public in-page API. The headless browser page and external tools can use it.
    window.Rhylead = {
      version: '1.0.0',
      getScore: function () { return state.score; },
      getMixState: function () { return cloneMixState(); },
      compile: function () { return compileNow(); },
      play: function () { togglePlayback(); },
      pause: function () { pausePlayback(); },
      stop: function () { stopPlayback(); },
      seek: function (beat) { seekToBeat(beat); },
      renderWav: function (opts) { return AudioEngine.renderWav(state.score, state.mix, opts || {}); },
      encodeMidi: function () { return Midi.encodeMidi(state.score, state.mix); }
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
