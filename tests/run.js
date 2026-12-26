#!/usr/bin/env node
/*
 * Rhylead test runner. Spawns each test in a clean process so the Node test
 * harness, fake DOM and headless renderers do not share module state. It also
 * removes an inherited --jitless flag, which makes DSP tests dramatically
 * faster on the tablet-class target this project is built for.
 */
'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const runs = [
  { file: 'core.test.js' },
  { file: 'compiler.test.js' },
  { file: 'midi.test.js' },
  { file: 'audio.test.js' },
  { file: 'headless-browser.test.js' },
  { file: 'pluck.test.js' },
  { file: 'dom-boot.test.js' },
  { file: 'dom-boot.test.js', env: { RHYLEAD_SAVED_TEST: '1' }, label: 'dom restore (saved)' },
  { file: 'dom-boot.test.js', env: { RHYLEAD_SAVED_TEST: 'invalid' }, label: 'dom restore (broken draft)' },
  { file: 'headless.test.js', args: ['--test'] }
];

function baseEnv() {
  const env = Object.assign({}, process.env);
  if (env.NODE_OPTIONS) {
    env.NODE_OPTIONS = env.NODE_OPTIONS.replace(/--jitless\b/g, '').trim();
    if (!env.NODE_OPTIONS) delete env.NODE_OPTIONS;
  }
  return env;
}

let failures = 0;
const started = Date.now();

runs.forEach((run) => {
  const env = baseEnv();
  delete env.RHYLEAD_SAVED_TEST;
  if (run.env) Object.assign(env, run.env);
  const label = run.label || run.file;
  const t0 = Date.now();
  process.stdout.write('\n▶ ' + label + '\n');
  const result = spawnSync(process.execPath, (run.args || []).concat([path.join(__dirname, run.file)]), {
    cwd: ROOT,
    stdio: 'inherit',
    env: env
  });
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  if (result.status !== 0) {
    failures++;
    console.error('✖ ' + label + ' failed (exit ' + result.status + ') after ' + elapsed + 's');
  } else {
    console.log('✔ ' + label + ' (' + elapsed + 's)');
  }
});

const total = ((Date.now() - started) / 1000).toFixed(1);
if (failures) {
  console.error('\n' + failures + ' test group(s) failed in ' + total + 's.');
  process.exit(1);
}
console.log('\nAll Rhylead test groups passed in ' + total + 's.');
