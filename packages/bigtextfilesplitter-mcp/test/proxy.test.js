import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(here, '..');
const entry = path.join(pkgRoot, 'src', 'index.js');

const ENV_VAR = 'WITHDATA_BIGTEXTFILESPLITTER_BIN';
const BINARY = 'BigTextFileSplitterCmd';
const PRODUCT_URL = 'https://www.withdata.com/big-text-file-splitter/';
const DOWNLOAD_URL = 'https://www.withdata.com/big-text-file-splitter/download.html';
const PORTABLE_URL = 'https://www.withdata.com/big-text-file-splitter/portable.html';
const NPM_NAME = '@withdata/bigtextfilesplitter-mcp';

const FAKE_CHILD = String.raw`
let buffer = '';
function send(id, payload) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n');
}
function handle(line) {
  const text = line.trim();
  if (!text) return;
  const msg = JSON.parse(text);
  if (!Object.prototype.hasOwnProperty.call(msg, 'id') || msg.id === null) return;
  if (msg.method === 'initialize') {
    send(msg.id, {
      result: {
        protocolVersion: (msg.params && msg.params.protocolVersion) || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'Fake Child MCP', version: '9.9.9' }
      }
    });
    return;
  }
  if (msg.method === 'ping') {
    send(msg.id, { result: {} });
    return;
  }
  if (msg.method === 'tools/list') {
    send(msg.id, { result: { tools: [
      { name: 'probe', inputSchema: { type: 'object' } },
      { name: 'version', inputSchema: { type: 'object' } }
    ] } });
    return;
  }
  if (msg.method === 'tools/call') {
    send(msg.id, { result: {
      content: [{ type: 'text', text: JSON.stringify(msg.params) }],
      isError: false
    } });
    return;
  }
  send(msg.id, { error: { code: -32601, message: 'unknown method' } });
}
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    handle(buffer.slice(0, idx));
    buffer = buffer.slice(idx + 1);
  }
});
process.stdin.on('end', () => {
  if (buffer.trim()) handle(buffer);
  if (process.env.FAKE_EXIT) process.exitCode = Number(process.env.FAKE_EXIT);
});
`;

function runWrapper({ input, cwd, env = {} }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

function parseJsonLines(stdout) {
  const lines = stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.map((line) => JSON.parse(line));
}

function makeFakeDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'withdata-mcp-test-'));
  fs.writeFileSync(path.join(dir, 'mcp'), FAKE_CHILD, 'utf8');
  return dir;
}

const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } };
const initialized = { jsonrpc: '2.0', method: 'notifications/initialized' };

test('forwards initialize, tools/list and tools/call to child MCP without stdout noise', async () => {
  const dir = makeFakeDir();
  try {
    const requests = [
      init,
      initialized,
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'probe', arguments: { foo: 'bar', n: 7 } } },
      { jsonrpc: '2.0', id: 4, method: 'ping' }
    ];
    const res = await runWrapper({
      cwd: dir,
      env: { [ENV_VAR]: process.execPath, FAKE_EXIT: '' },
      input: requests.map((r) => JSON.stringify(r)).join('\n') + '\n'
    });
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.stderr.trim(), '');
    const lines = parseJsonLines(res.stdout);
    assert.equal(lines.length, 4);
    assert.equal(lines[0].result.serverInfo.name, 'Fake Child MCP');
    assert.equal(lines[0].result.serverInfo.version, '9.9.9');
    assert.deepEqual(lines[1].result.tools.map((t) => t.name), ['probe', 'version']);
    const call = JSON.parse(lines[2].result.content[0].text);
    assert.equal(call.name, 'probe');
    assert.deepEqual(call.arguments, { foo: 'bar', n: 7 });
    assert.equal(lines[2].result.isError, false);
    assert.deepEqual(lines[3].result, {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('propagates child exit code', async () => {
  const dir = makeFakeDir();
  try {
    const res = await runWrapper({
      cwd: dir,
      env: { [ENV_VAR]: process.execPath, FAKE_EXIT: '7' },
      input: JSON.stringify(init) + '\n'
    });
    assert.equal(res.code, 7, res.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing binary prints install instructions and version call is an MCP error', async () => {
  const dir = makeFakeDir();
  const missing = path.join(dir, 'does-not-exist', BINARY + (process.platform === 'win32' ? '.exe' : ''));
  try {
    const requests = [
      init,
      initialized,
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'version', arguments: {} } }
    ];
    const res = await runWrapper({
      cwd: dir,
      env: { [ENV_VAR]: missing },
      input: requests.map((r) => JSON.stringify(r)).join('\n') + '\n'
    });
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, new RegExp(BINARY + ' was not found'));
    assert.ok(res.stderr.includes(PRODUCT_URL), 'missing product URL');
    assert.ok(res.stderr.includes(DOWNLOAD_URL), 'missing download URL');
    assert.ok(res.stderr.includes(PORTABLE_URL), 'missing portable URL');
    assert.ok(res.stderr.includes(`install.txt`), 'missing sh install command');
    assert.ok(res.stderr.includes(`install.ps1`), 'missing ps1 install command');
    assert.ok(res.stderr.includes(ENV_VAR), 'missing env override hint');
    assert.ok(res.stderr.includes(`"command":"${BINARY}"`), 'missing built-in MCP config example');
    assert.ok(res.stderr.includes('"args":["mcp"]'), 'missing built-in MCP args example');
    assert.ok(res.stderr.includes(`npx -y ${NPM_NAME}`), 'missing npx hint');

    const lines = parseJsonLines(res.stdout);
    assert.equal(lines.length, 3);
    assert.equal(lines[0].result.serverInfo.name, 'BigTextFileSplitter MCP');
    assert.deepEqual(lines[1].result.tools.map((t) => t.name), ['version']);
    assert.equal(lines[2].result.isError, true);
    assert.match(lines[2].result.content[0].text, /was not found/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
