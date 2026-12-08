#!/usr/bin/env node
// Convert Lab MCP server: zero npm dependencies.
//
//   MCP client (Claude Code, Claude Desktop, Cursor, ...)
//        │  JSON-RPC over stdio (one JSON message per line)
//        ▼
//   this server ── Chrome DevTools Protocol (Node's built-in WebSocket) ──► headless Chrome/Edge
//                                                                          └─ Convert Lab page → window.convertLab
//
// The browser does the converting (ffmpeg.wasm, pdf.js, canvas encoders, the hand-written ZIP/TAR/ICO
// writers), so agents get exactly the engine people use on the website. Files move in base64 chunks.
//
// Env:
//   CONVERT_LAB_URL      page to drive (default: the hosted Convert Lab)
//   CONVERT_LAB_BROWSER  path to a Chrome/Edge/Chromium executable (default: auto-detect)
//   CONVERT_LAB_IDLE_MS  close the browser after this much idle time (default 300000)

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, openSync, readSync, closeSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, platform } from 'node:os';
import { join, resolve, dirname, basename, extname, isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';

const VERSION = '1.0.0';
const PAGE_URL = process.env.CONVERT_LAB_URL || 'https://vijayathuluri.netlify.app/portfolioprojects/convert-lab.html';
const IDLE_MS = +process.env.CONVERT_LAB_IDLE_MS || 300000;
const CHUNK = 3 * 1024 * 1024; // raw bytes per chunk (≈4 MB of base64)
const log = (...a) => process.stderr.write('[convert-lab] ' + a.join(' ') + '\n'); // stdout is the protocol; logs go to stderr

/* ---------------- browser discovery + launch ---------------- */
function findBrowser() {
  if (process.env.CONVERT_LAB_BROWSER) return process.env.CONVERT_LAB_BROWSER;
  const pf = process.env.ProgramFiles || 'C:\\Program Files', pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', lad = process.env.LOCALAPPDATA || '';
  const candidates = platform() === 'win32' ? [
    join(pf, 'Google\\Chrome\\Application\\chrome.exe'), join(pf86, 'Google\\Chrome\\Application\\chrome.exe'), join(lad, 'Google\\Chrome\\Application\\chrome.exe'),
    join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'), join(pf, 'Microsoft\\Edge\\Application\\msedge.exe'),
  ] : platform() === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  ] : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'];
  const hit = candidates.find(p => p && existsSync(p));
  if (!hit) throw new Error('No Chrome, Edge or Chromium found. Install one, or set CONVERT_LAB_BROWSER to its executable path.');
  return hit;
}
const cacheRoot = () => join(process.env.LOCALAPPDATA || process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'convert-lab-mcp');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function launch(profile) {
  mkdirSync(profile, { recursive: true });
  const portFile = join(profile, 'DevToolsActivePort');
  rmSync(portFile, { force: true });
  const exe = findBrowser();
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
  let exited = false; proc.on('exit', () => { exited = true; });
  for (let i = 0; i < 150; i++) {
    if (existsSync(portFile)) {
      const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
      if (port && path) return { proc, ws: `ws://127.0.0.1:${port}${path}`, exe };
    }
    if (exited) break;
    await sleep(100);
  }
  try { proc.kill(); } catch {}
  return null;
}

/* ---------------- minimal CDP client ---------------- */
class CDP {
  constructor(url) { this.url = url; this.id = 0; this.pending = new Map(); }
  open() {
    if (typeof WebSocket === 'undefined') throw new Error('Node 22 or newer is required (built-in WebSocket).');
    return new Promise((res, rej) => {
      this.ws = new WebSocket(this.url);
      this.ws.onopen = () => res();
      this.ws.onerror = e => rej(new Error('DevTools connection failed: ' + (e.message || 'error')));
      this.ws.onclose = () => { for (const p of this.pending.values()) p.rej(new Error('Browser closed')); this.pending.clear(); this.closed = true; };
      this.ws.onmessage = ev => {
        const m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
        if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
      };
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
}

/* ---------------- the Convert Lab session ---------------- */
let session = null, starting = null, idleTimer = null;
async function getSession() {
  if (session && !session.cdp.closed) return session;
  if (starting) return starting;
  starting = (async () => {
    // Shared profile keeps ffmpeg's 31 MB core in the HTTP cache between runs. If another
    // instance holds it, fall back to a throwaway profile for this process.
    let b = await launch(join(cacheRoot(), 'profile'));
    let temp = null;
    if (!b) { temp = join(tmpdir(), `convert-lab-mcp-${process.pid}`); b = await launch(temp); }
    if (!b) throw new Error('Could not start the browser in headless mode.');
    const cdp = new CDP(b.ws); await cdp.open();
    const { targetId } = await cdp.send('Target.createTarget', { url: PAGE_URL });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const s = { cdp, sessionId, proc: b.proc, temp, exe: b.exe };
    for (let i = 0; i < 300; i++) {
      const r = await cdp.send('Runtime.evaluate', { expression: 'window.convertLab && window.convertLab.ready === true', returnByValue: true }, sessionId).catch(() => null);
      if (r?.result?.value === true) { log(`ready: ${basename(b.exe)} → ${PAGE_URL}`); return (session = s); }
      await sleep(100);
    }
    throw new Error(`Convert Lab did not load from ${PAGE_URL} within 30 s (offline, or wrong CONVERT_LAB_URL?)`);
  })().finally(() => { starting = null; });
  return starting;
}
function touch() { clearTimeout(idleTimer); idleTimer = setTimeout(shutdown, IDLE_MS); }
function shutdown() {
  if (!session) return;
  try { session.cdp.ws.close(); } catch {}
  try { session.proc.kill(); } catch {}
  if (session.temp) setTimeout(() => { try { rmSync(session.temp, { recursive: true, force: true }); } catch {} }, 1500);
  session = null;
}
async function call(method, args = {}) {
  const s = await getSession(); touch();
  const expr = `window.convertLab.as('Claude Code plugin').${method}(${JSON.stringify(args)})`;
  const r = await s.cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, s.sessionId);
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'Page error').replace(/^Error: /, '').split('\n    at ')[0]);
  return r.result.value;
}

/* ---------------- file transfer ---------------- */
const absPath = p => isAbsolute(p) ? p : resolve(process.cwd(), p);
async function upload(path) {
  const full = absPath(path);
  if (!existsSync(full) || !statSync(full).isFile()) throw new Error(`Not a file: ${full}`);
  const size = statSync(full).size;
  const { uploadId } = await call('beginUpload', { name: basename(full), size });
  const fd = openSync(full, 'r'), buf = Buffer.alloc(Math.min(CHUNK, Math.max(1, size)));
  try {
    for (let off = 0; off < size; off += CHUNK) {
      const n = readSync(fd, buf, 0, Math.min(CHUNK, size - off), off);
      await call('uploadChunk', { uploadId, base64: buf.subarray(0, n).toString('base64') });
    }
  } finally { closeSync(fd); }
  return { uploadId, name: basename(full) };
}
function freePath(dir, name) {
  let p = join(dir, name);
  for (let i = 1; existsSync(p); i++) p = join(dir, `${basename(name, extname(name))} (${i})${extname(name)}`);
  return p;
}
async function download(outputId, dest) {
  const parts = [];
  for (let off = 0; ; ) {
    const r = await call('readOutput', { outputId, offset: off, length: CHUNK });
    parts.push(Buffer.from(r.base64, 'base64')); off += r.length;
    if (r.done) break;
  }
  writeFileSync(dest, Buffer.concat(parts));
  await call('releaseOutput', { outputId });
  return dest;
}

/* ---------------- MCP tools ---------------- */
const optionsSchema = { type: 'object', description: 'Conversion options. Keys: quality (40-100), width (px), maxsize ("10MB": fits video/audio/images under a size), start, duration (seconds), fps, crf, bitrate ("128k"), copy (remux without re-encoding), colors (SVG), page ("fit"|"a4"), delay (s per image for GIFs), dpi, pages ("1-3,7") for PDFs.', additionalProperties: true };
const TOOLS = [
  { name: 'convert_files', description: 'Convert local files with Convert Lab: video, audio, images (HEIC too), PDF, Word, EPUB, Markdown, GIF, and ZIP/TAR archives. Runs in a local headless browser; files never leave this machine. Give "to" for one step or "recipe" for a pipeline like "mp4:maxsize=10MB,width=1280|gif:width=480". Writes outputs next to the first input (or to outDir) without overwriting, and returns their paths plus the steps that ran. Several images converted to "pdf" or "gif" become one multi-page PDF or one animation.',
    inputSchema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' }, description: 'Input file paths (absolute, or relative to the working directory)' }, to: { type: 'string', description: 'Target format, e.g. mp4, mp3, gif, jpg, png, webp, pdf, docx, txt, epub, zip, tgz' }, recipe: { type: 'string', description: 'Multi-step pipeline instead of "to"' }, options: optionsSchema, outDir: { type: 'string', description: 'Folder for outputs (default: the first input\'s folder)' } }, required: ['paths'] },
    annotations: { title: 'Convert files', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async a => {
      if (!a.paths?.length) throw new Error('"paths" is required.');
      if (!a.to && !a.recipe) throw new Error('Give "to" (e.g. "mp4") or a "recipe".');
      if (a.options?.engine === 'print') throw new Error('engine "print" needs a person at a print dialog. Leave engine unset to use html2pdf.');
      const files = []; for (const p of a.paths) files.push(await upload(p));
      const r = await call('convert', { files, to: a.to, recipe: a.recipe, options: a.options || {}, returnData: false, showInPage: false });
      const outDir = absPath(a.outDir || dirname(absPath(a.paths[0])));
      mkdirSync(outDir, { recursive: true });
      const written = [], errors = [];
      for (const o of r.outputs) {
        if (o.error) { errors.push(`${o.from || 'input'}: ${o.error}`); continue; }
        const dest = await download(o.outputId, freePath(outDir, o.name));
        written.push({ path: dest, size: o.size, from: o.from });
      }
      return { ok: written.length > 0, written, errors, ms: r.ms, steps: r.steps };
    } },
  { name: 'inspect_files', description: 'Identify local files by their signature bytes instead of their extensions. Reports the real format, extension mismatches, photo metadata (camera, capture time, GPS location: a privacy warning before sharing), and which formats each file can be converted to. Read-only.',
    inputSchema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' } } }, required: ['paths'] },
    annotations: { title: 'Inspect files', readOnlyHint: true, openWorldHint: false },
    run: async a => { const files = []; for (const p of a.paths || []) files.push(await upload(p)); return call('inspect', { files }); } },
  { name: 'plan_conversion', description: 'Dry run. Explains how a conversion or recipe would run without running it: the engine per step, the exact ffmpeg command with each flag explained for audio and video, and whether the output will likely be larger or smaller, and why. Use it to explain a conversion, or to check that a route exists before converting.',
    inputSchema: { type: 'object', properties: { from: { type: 'string', description: 'Input format, e.g. "mov", "heic", "pdf"' }, to: { type: 'string' }, recipe: { type: 'string' }, options: optionsSchema }, required: ['from'] },
    annotations: { title: 'Plan a conversion', readOnlyHint: true, openWorldHint: false },
    run: a => call('plan', a) },
  { name: 'list_conversions', description: 'List supported input formats, reachable targets, option keys and ready-made recipes (email-ready video, Discord clip, web photos without GPS, photos to one PDF, podcast audio, favicon). Each recipe includes a link that opens the same pipeline for a person in their browser.',
    inputSchema: { type: 'object', properties: { from: { type: 'string', description: 'Optional input format to filter by' } } },
    annotations: { title: 'List conversions', readOnlyHint: true, openWorldHint: false },
    run: a => call('listConversions', a) },
  { name: 'convert_units', description: 'Convert a value between units: length, mass, volume, area, speed, digital storage (KB vs KiB), time, energy, temperature.',
    inputSchema: { type: 'object', properties: { value: { type: 'number' }, from: { type: 'string' }, to: { type: 'string' } }, required: ['value', 'from', 'to'] },
    annotations: { title: 'Convert units', readOnlyHint: true, openWorldHint: false },
    run: a => call('units', a) },
  { name: 'convert_time', description: 'Convert a wall-clock time between IANA time zones (DST-aware: flags times that do not exist or happen twice), or turn a Unix timestamp (seconds or milliseconds) into dates.',
    inputSchema: { type: 'object', properties: { datetime: { type: 'string', description: 'e.g. 2026-07-01T09:00' }, zone: { type: 'string', description: 'IANA zone of datetime, e.g. America/New_York' }, toZones: { type: 'array', items: { type: 'string' } }, timestamp: { type: 'number' } } },
    annotations: { title: 'Convert time', readOnlyHint: true, openWorldHint: false },
    run: a => call('time', a) },
];

/* ---------------- MCP over stdio (JSON-RPC 2.0, newline-delimited) ---------------- */
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });
async function handle(msg) {
  const { id, method, params = {} } = msg;
  if (id === undefined) return; // notifications (initialized, cancelled, ...) need no reply
  try {
    switch (method) {
      case 'initialize':
        return reply(id, { protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'convert-lab', title: 'Convert Lab', version: VERSION },
          instructions: 'Converts local files in a headless browser. Nothing is uploaded. Call plan_conversion to explain or check a route, convert_files to do the work, and inspect_files before sharing photos (it reports GPS location).' });
      case 'ping': return reply(id, {});
      case 'tools/list': return reply(id, { tools: TOOLS.map(({ run, ...t }) => t) });
      case 'tools/call': {
        const t = TOOLS.find(x => x.name === params.name);
        if (!t) return fail(id, -32602, `Unknown tool: ${params.name}`);
        try {
          const out = await t.run(params.arguments || {});
          return reply(id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] });
        } catch (e) {
          return reply(id, { content: [{ type: 'text', text: e.message }], isError: true });
        }
      }
      default: return fail(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) { fail(id, -32603, e.message); }
}
createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return;
  let msg; try { msg = JSON.parse(line); } catch { return fail(null, -32700, 'Parse error'); }
  handle(msg);
}).on('close', () => { shutdown(); process.exit(0); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { shutdown(); process.exit(0); });
process.on('exit', () => { try { session?.proc.kill(); } catch {} });
log(`v${VERSION} on stdio; page ${PAGE_URL}`);
