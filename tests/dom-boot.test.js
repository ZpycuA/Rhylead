/*
 * Boot smoke test: runs the real studio app against a tiny fake DOM.
 * It catches missing IDs, bad initial wiring and boot-time exceptions without
 * needing a browser. Audio is intentionally not exercised here.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

class FakeClassList {
  constructor(initial) { this.set = new Set(initial || []); }
  add(...names) { names.forEach(n => this.set.add(n)); }
  remove(...names) { names.forEach(n => this.set.delete(n)); }
  toggle(name, force) {
    if (force === undefined) force = !this.set.has(name);
    if (force) this.set.add(name); else this.set.delete(name);
    return force;
  }
  contains(name) { return this.set.has(name); }
}

class FakeElement {
  constructor(tag, id) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.nodeName = this.tagName;
    this.id = id || '';
    this.classList = new FakeClassList();
    this.style = {};
    this.dataset = {};
    this.attributes = {};
    this.children = [];
    this.listeners = {};
    this.parentNode = null;
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = '';
    this.title = '';
    this.textContent = '';
    this.innerHTML = '';
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.scrollHeight = 100;
    this.clientWidth = 800;
    this.clientHeight = 600;
    this.offsetWidth = 100;
    this.offsetHeight = 20;
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this._queries = {};
    this.files = [];
  }
  addEventListener(type, fn) { (this.listeners[type] || (this.listeners[type] = [])).push(fn); }
  removeEventListener(type, fn) { if (this.listeners[type]) this.listeners[type] = this.listeners[type].filter(f => f !== fn); }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'id') this.id = String(value);
    if (name.indexOf('data-') === 0) {
      const key = name.slice(5).replace(/-([a-z])/g, (m, c) => c.toUpperCase());
      this.dataset[key] = String(value);
    }
  }
  getAttribute(name) { return this.attributes[name] === undefined ? null : this.attributes[name]; }
  removeAttribute(name) { delete this.attributes[name]; }
  querySelector(sel) { return this._queries[sel] || null; }
  querySelectorAll(sel) { return []; }
  appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
  removeChild(child) { this.children = this.children.filter(c => c !== child); child.parentNode = null; return child; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  focus() { document.activeElement = this; }
  blur() { if (document.activeElement === this) document.activeElement = document.body; }
  closest(sel) {
    let el = this;
    while (el) {
      if (sel === 'button' && el.tagName === 'BUTTON') return el;
      el = el.parentNode;
    }
    return null;
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }; }
  scrollTo() {}
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  click() { (this.listeners.click || []).slice().forEach(fn => fn({ target: this, currentTarget: this, detail: 1, preventDefault() {} })); }
}

class FakeCanvas extends FakeElement {
  constructor() {
    super('canvas');
    this.width = 800; this.height = 600;
    this._ctx = makeFakeContext();
  }
  getContext() { return this._ctx; }
}

function makeFakeContext() {
  const noop = () => {};
  const ctx = {
    setTransform: noop, clearRect: noop, save: noop, restore: noop, beginPath: noop,
    moveTo: noop, lineTo: noop, stroke: noop, fill: noop, fillRect: noop, strokeRect: noop,
    arc: noop, arcTo: noop, closePath: noop, clip: noop, rect: noop, fillText: noop,
    drawImage: noop, setLineDash: noop, measureText: (text) => ({ width: String(text).length * 7 }),
    createLinearGradient: () => ({ addColorStop: noop })
  };
  return ctx;
}

const elements = new Map();
function make(tag, id) {
  const el = tag === 'canvas' ? new FakeCanvas() : new FakeElement(tag, id);
  if (id) { el.id = id; elements.set(id, el); }
  return el;
}

// Create one element per ID in index.html.
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const ids = Array.from(new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g)).map(m => m[1])));
ids.forEach(id => make('div', id));
const stageCanvas = new FakeCanvas(); stageCanvas.id = 'stageCanvas'; elements.set('stageCanvas', stageCanvas);

// Elements queried via data selectors in collectUI.
const editorTabs = ['score', 'output'].map((name) => {
  const el = make('button'); el.classList.add('seg-btn'); el.dataset.editorTab = name; el.setAttribute('data-editor-tab', name); return el;
});
const stageTabs = ['arrange', 'notes', 'automation'].map((name) => {
  const el = make('button'); el.classList.add('seg-btn'); el.dataset.stageView = name; el.setAttribute('data-stage-view', name); return el;
});
const quickButtons = ['track', 'beat', 'air', 'chord'].map((name) => {
  const el = make('button'); el.classList.add('chip'); el.dataset.insert = name; el.setAttribute('data-insert', name); return el;
});

function camel(name) { return name.replace(/-([a-z])/g, (m, c) => c.toUpperCase()); }

// Editor DOM relationships.
const gutter = elements.get('editorGutter');
const lineNumbers = make('div', 'fakeLineNumbers'); lineNumbers.classList.add('line-numbers');
gutter._queries['.line-numbers'] = lineNumbers;
const highlight = elements.get('editorHighlight');
const codeEl = make('code', 'fakeEditorCode');
highlight._queries['code'] = codeEl;

// Basic value attributes used during boot.
const master = elements.get('masterGain'); if (master) master.value = '84';
const wavRate = elements.get('wavRate'); if (wavRate) wavRate.value = '44100';
const autoToggle = elements.get('autoRunToggle'); if (autoToggle) autoToggle.checked = false;

const body = new FakeElement('body');
const documentElement = new FakeElement('html');
documentElement.classList.add('show-home-first');

const FakeEvent = class {
  constructor(type) { this.type = type; this.target = null; this.currentTarget = null; this.defaultPrevented = false; }
  preventDefault() { this.defaultPrevented = true; }
};

const rAFQueue = [];
const fakeWindow = globalThis;
fakeWindow.window = fakeWindow;
fakeWindow.self = fakeWindow;
fakeWindow.document = {
  readyState: 'complete',
  title: '',
  activeElement: body,
  visibilityState: 'visible',
  documentElement,
  body,
  head: new FakeElement('head'),
  getElementById(id) { return elements.get(id) || null; },
  querySelector(sel) { return null; },
  querySelectorAll(sel) {
    if (sel === '[data-editor-tab]') return editorTabs;
    if (sel === '[data-stage-view]') return stageTabs;
    if (sel === '[data-insert]') return quickButtons;
    if (sel === '#mixerStrips .strip' || sel === '#mixerStrips [data-meter-id]') return [];
    if (sel === '#guideContent .guide-code pre code') return [];
    return [];
  },
  createElement(tag) { return tag === 'canvas' ? new FakeCanvas() : new FakeElement(tag); },
  createTextNode(text) { const el = new FakeElement('text'); el.textContent = text; return el; },
  addEventListener() {},
  removeEventListener() {},
  contains() { return true; }
};
try { Object.defineProperty(fakeWindow, 'navigator', { value: { userAgent: 'node-test', requestMIDIAccess: undefined }, configurable: true, writable: true }); } catch (e) { /* Node global may be locked */ }
fakeWindow.devicePixelRatio = 1;
fakeWindow.localStorage = {
  _data: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._data, k) ? this._data[k] : null; },
  setItem(k, v) { this._data[k] = String(v); },
  removeItem(k) { delete this._data[k]; }
};
fakeWindow.requestAnimationFrame = (fn) => { rAFQueue.push(fn); return rAFQueue.length; };
fakeWindow.cancelAnimationFrame = () => {};
fakeWindow.setTimeout = () => 0;
fakeWindow.clearTimeout = () => {};
fakeWindow.setInterval = () => 0;
fakeWindow.clearInterval = () => {};
fakeWindow.confirm = () => true;
fakeWindow.alert = () => {};
fakeWindow.addEventListener = () => {};
fakeWindow.removeEventListener = () => {};
fakeWindow.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe() {} disconnect() {} };
fakeWindow.getComputedStyle = () => ({ lineHeight: '20.5px' });
fakeWindow.Event = FakeEvent;
fakeWindow.Element = FakeElement;
fakeWindow.URL = { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} };

// Load modules in the same order as index.html.
global.window = fakeWindow;
require(path.join(__dirname, '..', 'rhyl-core.js'));
require(path.join(__dirname, '..', 'rhyl-compiler.js'));
require(path.join(__dirname, '..', 'rhyl-synth.js'));
require(path.join(__dirname, '..', 'rhyl-engine.js'));
require(path.join(__dirname, '..', 'rhyl-midi.js'));
require(path.join(__dirname, '..', 'rhyl-demos.js'));
require(path.join(__dirname, '..', 'rhyl-guide.js'));
require(path.join(__dirname, '..', 'rhyl-editor.js'));
require(path.join(__dirname, '..', 'rhyl-stage.js'));

const savedMode = process.env.RHYLEAD_SAVED_TEST || '';
const savedScenario = savedMode !== '';
if (savedScenario) {
  const demo = fakeWindow.RhyleadDemos.find(d => d.id === 'afterglow');
  assert.ok(demo, 'saved-session test needs the Afterglow demo');
  fakeWindow.localStorage.setItem('rhylead.session.v1', JSON.stringify({
    v: 1,
    code: savedMode === 'invalid' ? "project({ title: 'Broken Draft' });\nconst = ;\n" : demo.code,
    lastGoodCode: demo.code,
    mix: {
      masterGain: 0.72,
      channels: {
        keys: { gain: 0.42, pan: -0.3, reverb: 0.4, delay: 0.2, drive: 0.1, mute: false, solo: false }
      }
    },
    demoId: 'afterglow',
    autoRun: true,
    stageMode: 'notes',
    automationParam: null,
    selectedTrackId: 'drums',
    keybedOctave: 5,
    mixerCollapsed: true,
    savedAt: Date.now()
  }));
}

require(path.join(__dirname, '..', 'rhyl-app.js'));

assert.ok(fakeWindow.Rhylead, 'window.Rhylead API should exist after boot');

if (savedScenario) {
  const restoredScore = fakeWindow.Rhylead.getScore();
  assert.ok(restoredScore, 'saved session should restore a playable fallback score');
  assert.strictEqual(restoredScore.title, 'Afterglow');
  assert.ok(!elements.get('home').classList.contains('is-open'), 'saved sessions open directly into the studio');
  assert.strictEqual(elements.get('app').getAttribute('aria-hidden'), 'false');
  assert.strictEqual(elements.get('saveIndicator').textContent, 'SAVED');
  assert.strictEqual(elements.get('autoRunToggle').checked, true, 'auto-run preference should restore');
  assert.ok(elements.get('mixerPanel').classList.contains('is-collapsed'), 'mixer collapse preference should restore');
  assert.strictEqual(elements.get('projectTitleTop').textContent, 'Afterglow');
  const restoredMix = fakeWindow.Rhylead.getMixState();
  assert.strictEqual(restoredMix.masterGain, 0.72);
  assert.strictEqual(restoredMix.channels.keys.gain, 0.42);
  assert.strictEqual(restoredMix.channels.keys.pan, -0.3);
  assert.ok(elements.get('stageSelected').textContent.indexOf('Drums') !== -1, 'selected track should restore');
  assert.ok(elements.get('stageCrumb').textContent.indexOf('Drums') !== -1);
  const notesTab = stageTabs.find(t => t.dataset.stageView === 'notes');
  assert.ok(notesTab.classList.contains('is-active'), 'stage mode should restore');
  assert.ok(elements.get('consoleList').innerHTML.indexOf('log-line') !== -1, 'compiler output should restore');
  if (savedMode === 'invalid') {
    assert.ok(elements.get('editorInput').value.indexOf('Broken Draft') !== -1, 'the broken draft must stay in the editor');
    assert.strictEqual(elements.get('compileError').hidden, false, 'draft error should be shown');
    assert.ok(String(elements.get('compileErrorText').textContent).length > 0);
    assert.ok(String(elements.get('compileStatus').textContent).indexOf('编译失败') !== -1);
    assert.ok(elements.get('consoleList').innerHTML.indexOf('编译失败') !== -1);
    console.log('DOM restore fallback OK — broken draft preserved, last good score still playable');
  } else {
    assert.ok(elements.get('editorInput').value.indexOf('AFTERGLOW') !== -1);
    assert.strictEqual(elements.get('compileError').hidden, true);
    assert.ok(String(elements.get('compileStatus').textContent).indexOf('恢复') !== -1);
    console.log('DOM restore smoke test OK —' , restoredScore.title, restoredScore.tracks.length + ' tracks, saved mix and preferences');
  }
  process.exit(0);
}
const score = fakeWindow.Rhylead.getScore();
assert.ok(score, 'preview score should be loaded');
assert.strictEqual(score.title, 'Afterglow');
assert.strictEqual(elements.get('projectTitleTop').textContent, 'Afterglow');
assert.ok(elements.get('home').classList.contains('is-open'), 'home should be open on a fresh boot');
assert.ok(elements.get('app').classList.contains('is-ready'), 'app should be marked ready');
assert.ok(elements.get('editorInput').value.indexOf('AFTERGLOW') !== -1, 'demo code should be in the editor');
assert.strictEqual(elements.get('compileError').hidden, true);
assert.ok(String(elements.get('compileStatus').textContent).length > 0);
assert.ok(elements.get('stageEmpty').hidden === true || elements.get('stageEmpty').hidden === false);
assert.ok(fakeWindow.document.title.indexOf('Afterglow') !== -1, 'document title should include the score title');
assert.ok(elements.get('consoleList').innerHTML.indexOf('log-line') !== -1, 'compiler output should be rendered');
assert.strictEqual(fakeWindow.localStorage.getItem('rhylead.session.v1'), null, 'preview should not be autosaved before entering');

console.log('DOM boot smoke test OK —', score.title, score.tracks.length + ' tracks,', score.bars + ' bars');
console.log('rAF callbacks queued:', rAFQueue.length, '(drawing skipped)');

// Drain queued animation frames without a browser. This exercises the first
// StageView resize and its static drawing pass against the fake 2D context.
let ran = 0;
for (let guard = 0; guard < 8 && rAFQueue.length; guard++) {
  const batch = rAFQueue.splice(0, rAFQueue.length);
  batch.forEach(fn => { fn(16); ran++; });
}
console.log('animation frames drained:', ran, '— canvas drawing smoke OK');


// Simulate entering the studio from the home screen.
function fireClick(el) {
  (el.listeners.click || []).slice().forEach(fn => fn({
    target: el, currentTarget: el, detail: 1, button: 0,
    preventDefault() {}
  }));
}
const heroEnter = elements.get('btnHeroEnter');
assert.ok(heroEnter.listeners.click && heroEnter.listeners.click.length, 'hero enter should be wired');
fireClick(heroEnter);
assert.ok(!elements.get('home').classList.contains('is-open'), 'home should close after entering');
const savedSession = fakeWindow.localStorage.getItem('rhylead.session.v1');
assert.ok(savedSession, 'entering should autosave a session');
const savedData = JSON.parse(savedSession);
assert.strictEqual(savedData.demoId, 'afterglow');
assert.ok(savedData.code.indexOf('AFTERGLOW') !== -1);
// Run queued frames from closeHomeHome.
for (let guard = 0; guard < 6 && rAFQueue.length; guard++) {
  const batch = rAFQueue.splice(0, rAFQueue.length); batch.forEach(fn => fn(32));
}

// Open and close the on-screen performance keyboard. The synthetic keybed
// should render a two-octave piano for the selected melodic track.
const keybedBtn = elements.get('btnKeybed');
fireClick(keybedBtn);
assert.strictEqual(elements.get('keybed').hidden, false, 'keybed should open');
assert.ok(String(elements.get('keybed').innerHTML).indexOf('piano-key') !== -1, 'melodic keybed should contain piano keys');
assert.ok(String(elements.get('keybed').innerHTML).indexOf('keybed-head') !== -1);
fireClick(keybedBtn);
assert.strictEqual(elements.get('keybed').hidden, true, 'keybed should close');

// Break the code, then press Run. The previous score must survive.
const input = elements.get('editorInput');
const runBtn = elements.get('btnRun');
function setEditorValue(value) {
  input.value = value;
  (input.listeners.input || []).forEach(fn => fn({ target: input }));
}
setEditorValue('project({ title: "Broken" });\nconst x = ;\n');
fireClick(runBtn);
assert.strictEqual(elements.get('compileError').hidden, false, 'compile error should be visible');
assert.ok(String(elements.get('compileErrorText').textContent).length > 0);
assert.ok(fakeWindow.Rhylead.getScore(), 'last good score must survive a failed compile');
const beforeTitle = fakeWindow.Rhylead.getScore().title;

// Fix the code and run again.
setEditorValue('project({ title: "DOM Test", bpm: 100, meter: [4, 4], length: 4 });\n' +
  'const keys = track("Keys", "epiano", { gain: 0.5 });\n' +
  'keys.chord("Cm9", 0, 4, { octave: 3 });\n' +
  'const drums = track("Drums", "drumkit", { gain: 0.7 });\n' +
  'drums.steps("k...s...k...s...", { repeat: 2, step: 0.25 });\n' +
  'const air = track("Air", "ambient", { gain: 0.3 });\n' +
  'air.ambient("rain", 0, 16, { gain: 0.5 });\n');
fireClick(runBtn);
assert.strictEqual(elements.get('compileError').hidden, true, 'successful compile should clear error');
assert.strictEqual(fakeWindow.Rhylead.getScore().title, 'DOM Test');
assert.strictEqual(elements.get('projectTitleTop').textContent, 'DOM Test');
assert.notStrictEqual(beforeTitle, 'DOM Test');
// Drain drawing frames.
for (let guard = 0; guard < 6 && rAFQueue.length; guard++) {
  const batch = rAFQueue.splice(0, rAFQueue.length); batch.forEach(fn => fn(64));
}

// Switch stage tabs to Notes and Automation; the app should not throw and the
// static drawing pass should succeed.
for (const name of ['notes', 'automation', 'arrange']) {
  const tab = stageTabs.find(t => t.dataset.stageView === name);
  fireClick(tab);
  assert.ok(tab.classList.contains('is-active'), 'stage tab should become active: ' + name);
  for (let guard = 0; guard < 3 && rAFQueue.length; guard++) {
    const batch = rAFQueue.splice(0, rAFQueue.length); batch.forEach(fn => fn(80));
  }
}
console.log('DOM interaction smoke OK — compile error handling, recovery, stage modes');
