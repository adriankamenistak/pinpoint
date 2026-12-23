// Self-check: node test.js. Uses its own port and a temporary folder.
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PORT = 17391, ORIGIN = 'chrome-extension://egiogoonopoclbihcdhmjelkoghijhdc';
const dir = await mkdtemp(path.join(os.tmpdir(), 'pinpoint-test-'));
const start = async () => {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL('index.js', import.meta.url))],
    env: { ...process.env, PINPOINT_PORT: String(PORT), PINPOINT_DIR: path.join(dir, 'queue') }
  }));
  return client;
};
const post = (url, body, { headers, method = 'POST' } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: url, method, headers: { origin: ORIGIN, ...headers } }, res => {
    let s = '';
    res.on('error', reject); // the helper hangs up on oversized messages
    res.on('data', d => { s += d; }).on('end', () => resolve({ code: res.statusCode, ...JSON.parse(s) }));
  });
  req.on('error', reject);
  req.end(method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
});
const until = async (what, f) => {
  for (let i = 0; i < 60; i++) { try { if (await f()) return; } catch { /* not yet */ } await new Promise(r => setTimeout(r, 100)); }
  throw new Error('Timed out: ' + what);
};
const call = async (c, name, args = {}) => { const r = await c.callTool({ name, arguments: args }); return { text: r.content[0].text, isError: !!r.isError }; };

const clients = [];
try {
  const one = await start(); clients.push(one);
  await until('first helper listens', () => post('/list', {}));
  assert.deepEqual((await post('/list', {})).changes, []);
  assert.match((await call(one, 'pinpoint_get_changes')).text, /No Pinpoint changes/);

  const change = { title: 'bigger', page: 'http://localhost:3000/', prompt: 'Make it bigger. ěšč' };
  for (const [why, opts] of Object.entries({
    'website': { headers: { origin: 'https://evil.example' } }, 'other extension': { headers: { origin: 'chrome-extension://aaaa' } },
    'no origin': { headers: { origin: '' } }, 'rebound host': { headers: { host: 'evil.example' } }, 'GET': { method: 'GET' }
  })) assert.equal((await post('/add', change, opts)).code, 403, why);
  assert.equal((await post('/add', { title: 'x' })).code, 400);
  assert.equal((await post('/add', '{bad')).code, 400);
  assert.equal((await post('/constructor', {})).code, 404);
  const big = await post('/add', { ...change, prompt: 'x'.repeat(300 * 1024) }).catch(() => ({ code: 413 }));
  assert.equal(big.code, 413);
  assert.equal((await post('/list', {})).changes.length, 0, 'nothing refused was stored');

  const { id } = await post('/add', change);
  const two = await start(); clients.push(two);
  assert.equal((await two.listTools()).tools.length, 2);
  const got = (await call(two, 'pinpoint_get_changes')).text;
  assert.ok(got.includes(id) && got.includes('Make it bigger. ěšč') && got.includes('http://localhost:3000/'), 'a second session sees the change');
  assert.equal((await call(two, 'pinpoint_mark_done', { id: '../x', summary: '' })).isError, true);
  assert.equal((await call(two, 'pinpoint_mark_done', { id, summary: 'a.css:3 bigger' })).isError, false);
  assert.deepEqual((await post('/list', {})).changes, [{ id, title: 'bigger', status: 'done', summary: 'a.css:3 bigger' }]);
  assert.match((await call(one, 'pinpoint_get_changes')).text, /No Pinpoint changes/);

  const pid = one.transport.pid;
  await one.close();
  await until('the closed helper exits', () => { try { process.kill(pid, 0); return false; } catch { return true; } });
  await until('the second helper takes the port', () => post('/list', {}));
  assert.equal((await post('/list', {})).changes.length, 1);
  console.log('all ok');
} finally {
  await Promise.all(clients.map(c => c.close().catch(() => {})));
  await rm(dir, { recursive: true, force: true });
}
