#!/usr/bin/env node
/*
 * Tiny dependency-free static server for the Rhylead studio.
 *
 *   node tools/serve.js            -> http://127.0.0.1:4173
 *   PORT=8080 node tools/serve.js
 *   HOST=0.0.0.0 PORT=8080 node tools/serve.js
 *
 * A localhost origin is recommended for the studio: Web MIDI input and the
 * clipboard API require a secure context, which localhost provides.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 4173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mid': 'audio/midi',
  '.midi': 'audio/midi',
  '.txt': 'text/plain; charset=utf-8'
};

function resolveSafe(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split('?')[0]); } catch (e) { return null; }
  const relative = path.normalize(decoded).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
  const file = path.resolve(ROOT, relative || 'index.html');
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return null;
  return file;
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
    res.end('Method Not Allowed');
    return;
  }
  let file = resolveSafe(req.url === '/' ? '/index.html' : req.url);
  if (!file) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  fs.stat(file, (err, stat) => {
    if (!err && stat.isDirectory()) {
      file = path.join(file, 'index.html');
      fs.stat(file, (err2, stat2) => { serve(file, err2, stat2, req, res); });
    } else {
      serve(file, err, stat, req, res);
    }
  });
});

function serve(file, err, stat, req, res) {
  if (err || !stat || !stat.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(file).toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-store',
    'Cross-Origin-Opener-Policy': 'same-origin'
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(file).pipe(res);
}

server.on('error', (err) => {
  console.error('Could not start the Rhylead local server: ' + (err && err.message ? err.message : err));
  console.error('This can happen inside an environment that forbids TCP listeners. You can still open:');
  console.error('  index.html          (complete project, relative files)');
  console.error('  dist/Rhylead.html   (single-file studio)');
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('Rhylead Studio: http://' + HOST + ':' + PORT + '/');
  console.log('Headless runtime: http://' + HOST + ':' + PORT + '/headless.html');
  console.log('Press Ctrl+C to stop.');
});
