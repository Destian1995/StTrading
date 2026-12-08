import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const server = fileURLToPath(new URL('./server.mjs', import.meta.url));
const desktop = fileURLToPath(new URL('./.data/desktop/Ordivelto.exe', import.meta.url));
const url = 'http://127.0.0.1:4173';

async function terminalStatus() {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(700) });
    const page = await response.text();
    return response.ok && page.includes('<title>Ordivelto · Демо-терминал</title>') ? 'ready' : 'occupied';
  } catch {
    return 'unreachable';
  }
}

async function start() {
  const status = await terminalStatus();
  if (status === 'ready') return;
  if (status === 'occupied') throw new Error('Порт 4173 занят другим приложением.');

  const child = spawn(process.execPath, [server], {
    detached: true,
    env: { ...process.env, PORT: '4173' },
    stdio: 'ignore',
    windowsHide: true,
  });
  let spawnError;
  child.on('error', error => { spawnError = error; });
  child.unref();
  for (let attempt = 0; attempt < 30; attempt++) {
    const status = await terminalStatus();
    if (status === 'ready') return;
    if (spawnError) throw spawnError;
    if (status === 'occupied') throw new Error('Порт 4173 занят другим приложением.');
    await delay(200);
  }
  throw new Error('Сервер Ordivelto не запустился. Проверьте запуск командой node server.mjs из папки проекта.');
}

async function openTerminal() {
  const locations = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const browsers = [
    ['BraveSoftware/Brave-Browser/Application/brave.exe', '--new-window'],
    ['Google/Chrome/Application/chrome.exe', '--new-window'],
    ['Microsoft/Edge/Application/msedge.exe', '--new-window'],
    ['Mozilla Firefox/firefox.exe', '-new-window'],
  ];
  for (const [file, newWindow] of browsers) {
    const executable = locations.map(directory => join(directory, file)).find(candidate => existsSync(candidate));
    if (!executable) continue;
    const browser = spawn(executable, [newWindow, url], { detached: true, stdio: 'ignore' });
    const started = await new Promise(resolve => {
      const ready = setTimeout(() => resolve(true), 500);
      browser.once('error', () => resolve(false));
      browser.once('exit', code => resolve(code === 0));
      browser.once('close', () => clearTimeout(ready));
    });
    if (!started) continue;
    browser.unref();
    return;
  }
  throw new Error(`Откройте адрес ${url} в браузере. Терминал уже запущен.`);
}

try {
  if (process.argv.includes('--server-only')) {
    await start();
  } else if (process.argv.includes('--browser')) {
    await start();
    await openTerminal();
  } else {
    if (!existsSync(desktop)) throw new Error('Сначала соберите окно Ordivelto командой node desktop/build.mjs.');
    const app = spawn(desktop, [], { detached: true, stdio: 'ignore' });
    await new Promise((resolve, reject) => {
      app.once('spawn', resolve);
      app.once('error', reject);
    });
    app.unref();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
  if (!process.argv.includes('--server-only') && process.stdin.isTTY) {
    const input = createInterface({ input: process.stdin, output: process.stdout });
    await input.question('Нажмите Enter, чтобы закрыть окно.');
    input.close();
  }
}
