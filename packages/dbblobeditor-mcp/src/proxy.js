// Thin stdio proxy for a locally installed Withdata console MCP application.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

function isExecutable(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return false;
    if (process.platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function uniquePaths(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item) continue;
    const key = process.platform === 'win32' ? item.toLowerCase() : item;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function binaryNames(config, platform) {
  const app = config.app;
  const appLower = app.toLowerCase();
  const cmd = config.binary;
  const cmdLower = String(cmd).toLowerCase();
  const baseNames = uniquePaths([cmd, cmdLower, app, appLower, appLower + 'cmd']);
  const names = [];
  for (const base of baseNames) {
    if (platform === 'win32') {
      names.push(base.toLowerCase().endsWith('.exe') ? base : base + '.exe');
    } else {
      names.push(base);
    }
  }
  return uniquePaths(names);
}

export function buildMissingMessage(config) {
  const builtinConfig = JSON.stringify({
    mcpServers: {
      [config.app]: { command: config.binary, args: ['mcp'] }
    }
  });
  const lines = [
    `${config.binary} was not found.`,
    '',
    `Install ${config.app} first:`,
    `  Product page: ${config.productUrl}`,
    `  Download page: ${config.downloadUrl}`,
    `  Portable page: ${config.portableUrl}`,
    '',
    'One-line portable install:',
    `  Windows PowerShell: ${config.installPs1}`,
    `  Linux / macOS:      ${config.installSh}`,
    '',
    'Built-in MCP config (without the npx wrapper):',
    `  {"command":"${config.binary}","args":["mcp"]}`,
    `  Example client config: ${builtinConfig}`,
    '',
    `Or set ${config.envVar} to the full path of ${config.binary}${process.platform === 'win32' ? '.exe' : ''} to use a custom install location.`,
    `After installing the app, you can also run: npx -y ${config.npmName}`
  ];
  return lines.join('\n');
}

export function resolveBinary(config, env = process.env, platform = process.platform) {
  const overrideRaw = env[config.envVar];
  const override = overrideRaw ? String(overrideRaw).trim().replace(/^"(.*)"$/, '$1') : '';
  if (override) {
    if (isExecutable(override)) return { path: override, source: 'env' };
    return { path: null, tried: [override], envSet: true };
  }

  const tried = [];
  const names = binaryNames(config, platform);
  const pathDirs = String(env.PATH || env.Path || '')
    .split(platform === 'win32' ? ';' : ':')
    .map((d) => d.trim())
    .filter(Boolean);

  for (const dir of pathDirs) {
    for (const name of names) tried.push(path.join(dir, name));
  }

  const app = config.app;
  const appLower = app.toLowerCase();
  const cmd = config.binary;
  const cmdName = platform === 'win32' ? (cmd.toLowerCase().endsWith('.exe') ? cmd : cmd + '.exe') : cmd;

  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || env.LocalAppData;
    const programFiles = env.ProgramFiles || env.PROGRAMFILES;
    const programFilesX86 = env['ProgramFiles(x86)'] || env.PROGRAMFILES_X86;
    const roots = [
      localAppData && path.join(localAppData, 'Programs'),
      localAppData && path.join(localAppData, 'Withdata'),
      programFiles && path.join(programFiles, 'Withdata Software'),
      programFiles && path.join(programFiles, 'Withdata'),
      programFiles,
      programFilesX86 && path.join(programFilesX86, 'Withdata Software'),
      programFilesX86,
      path.join(os.homedir(), 'AppData', 'Local', 'Programs')
    ].filter(Boolean);
    for (const root of roots) {
      for (const folder of [app, appLower]) {
        tried.push(path.join(root, folder, cmdName));
        tried.push(path.join(root, folder, appLower + 'cmd.exe'));
        tried.push(path.join(root, folder, app + '.exe'));
      }
    }
  } else if (platform === 'darwin') {
    const home = os.homedir();
    const roots = [
      path.join(home, 'Applications'),
      path.join(home, 'Applications', app + '.app', 'Contents', 'MacOS'),
      path.join(home, '.local', 'share', app),
      path.join(home, '.local', 'bin'),
      '/Applications',
      path.join('/Applications', app + '.app', 'Contents', 'MacOS'),
      '/usr/local/bin',
      '/opt/homebrew/bin'
    ];
    for (const root of roots) {
      tried.push(path.join(root, cmdName));
      tried.push(path.join(root, appLower));
    }
  } else {
    const home = os.homedir();
    const roots = [
      path.join(home, '.local', 'share', app),
      path.join(home, '.local', 'share', appLower),
      path.join(home, '.local', 'bin'),
      '/usr/local/bin',
      '/usr/bin',
      path.join('/opt', appLower),
      path.join('/usr/lib', appLower)
    ];
    for (const root of roots) {
      tried.push(path.join(root, cmdName));
      tried.push(path.join(root, appLower));
    }
  }

  for (const candidate of uniquePaths(tried)) {
    if (isExecutable(candidate)) return { path: candidate, source: 'search' };
  }
  return { path: null, tried: uniquePaths(tried), envSet: false };
}

function writeJsonLine(id, payload) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n');
}

export function startMissingServer(config, missingMessage) {
  process.exitCode = 1;

  if (process.stdin.isTTY) return;

  let buffer = '';
  function handleLine(line) {
    const text = line.trim();
    if (!text) return;
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;
    if (!Object.prototype.hasOwnProperty.call(msg, 'id') || msg.id === null) return;

    if (msg.method === 'initialize') {
      writeJsonLine(msg.id, {
        result: {
          protocolVersion: (msg.params && msg.params.protocolVersion) || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: config.title, version: config.version },
          instructions: missingMessage
        }
      });
      return;
    }
    if (msg.method === 'ping') {
      writeJsonLine(msg.id, { result: {} });
      return;
    }
    if (msg.method === 'tools/list') {
      writeJsonLine(msg.id, {
        result: {
          tools: [{
            name: 'version',
            description: 'Report wrapper/application status. Returns the installation instructions when the application is not installed.',
            inputSchema: { type: 'object', properties: {} }
          }]
        }
      });
      return;
    }
    if (msg.method === 'tools/call') {
      writeJsonLine(msg.id, {
        result: {
          content: [{ type: 'text', text: missingMessage }],
          isError: true
        }
      });
      return;
    }
    writeJsonLine(msg.id, {
      error: { code: -32601, message: `Method not found: ${String(msg.method || '')}` }
    });
  }

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      handleLine(line);
    }
  });
  process.stdin.on('end', () => {
    if (buffer.trim()) handleLine(buffer);
    buffer = '';
  });
}

export function runProxy(config, env = process.env) {
  const missingMessage = buildMissingMessage(config);
  const resolved = resolveBinary(config, env);

  if (!resolved.path) {
    process.stderr.write(missingMessage + '\n');
    startMissingServer(config, missingMessage);
    return;
  }

  const child = spawn(resolved.path, ['mcp'], {
    stdio: 'inherit',
    windowsHide: true
  });

  child.on('error', (err) => {
    process.stderr.write(`Failed to start ${config.binary} at ${resolved.path}: ${err.message}\n\n${missingMessage}\n`);
    process.exit(1);
  });

  child.on('close', (code, signal) => {
    if (signal) process.exit(1);
    process.exit(code == null ? 1 : code);
  });

  const forwardSignal = (signal) => {
    try { child.kill(signal); } catch { /* child already gone */ }
  };
  process.once('SIGINT', () => forwardSignal('SIGINT'));
  process.once('SIGTERM', () => forwardSignal('SIGTERM'));
}
