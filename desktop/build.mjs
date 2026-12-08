import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const cache = join(root, '.data', 'desktop-sdk');
const output = join(root, '.data', 'desktop');
const archive = join(cache, 'webview2.nupkg');
const version = '1.0.2903.40';
const digest = 'ef128016dd1e51c59178c827ed5b8aa3322c57afa8675d930f8109505542ad74';
const packagePath = `microsoft.web.webview2/${version}/microsoft.web.webview2.${version}.nupkg`;
const sources = [
  `https://api.nuget.org/v3-flatcontainer/${packagePath}`,
  `https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/${version}`,
];

function verified(bytes) {
  return createHash('sha256').update(bytes).digest('hex') === digest;
}

async function prepareSdk() {
  let bytes = await readFile(archive).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!bytes || !verified(bytes)) {
    const controller = new AbortController();
    try {
      bytes = await Promise.any(sources.map(async url => {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
        const response = await fetch(url, { signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const download = Buffer.from(await response.arrayBuffer());
        if (!verified(download)) throw new Error('SDK checksum mismatch');
        return download;
      }));
    } catch (error) {
      throw new Error('Не удалось получить официальный SDK WebView2 из NuGet. ' + error.errors.map(item => item.message).join(', '));
    } finally {
      controller.abort();
    }
    await writeFile(archive, bytes);
  }
}

async function build() {
  if (process.platform !== 'win32') throw new Error('Окно Ordivelto собирается на Windows.');
  const arch = { x64: 'x64', ia32: 'x86', arm64: 'arm64' }[process.arch];
  if (!arch) throw new Error('Эта архитектура Windows не поддерживается.');
  const windows = process.env.WINDIR || 'C:\\Windows';
  const compilers = ['Framework64', 'Framework'].map(name => join(windows, 'Microsoft.NET', name, 'v4.0.30319', 'csc.exe'));
  const compiler = compilers.find(existsSync);
  if (!compiler) throw new Error('Не найден компилятор Microsoft .NET Framework.');
  await Promise.all([mkdir(cache, { recursive: true }), mkdir(output, { recursive: true })]);
  await prepareSdk();

  const assemblies = ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll'];
  const files = [...assemblies.map(name => `lib/net462/${name}`), `runtimes/win-${arch}/native/WebView2Loader.dll`];
  execFileSync(join(windows, 'System32', 'tar.exe'), ['-xf', archive, '-C', cache, ...files], { stdio: 'inherit', windowsHide: true });

  const executable = join(output, 'Ordivelto.exe');
  const icon = join(root, 'desktop', 'Ordivelto.ico');
  execFileSync(compiler, [
    '/nologo', '/target:winexe', '/optimize+', '/codepage:65001', `/platform:${arch}`, `/out:${executable}`, `/win32icon:${icon}`,
    '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
    ...files.slice(0, assemblies.length).map(file => `/reference:${join(cache, file)}`),
    join(root, 'desktop', 'Program.cs'),
  ], { stdio: 'inherit', windowsHide: true });
  await Promise.all([...assemblies, 'WebView2Loader.dll'].map((name, index) => copyFile(join(cache, files[index]), join(output, name))));
  console.log(executable);
}

try {
  await build();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
