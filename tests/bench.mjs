// Manual benchmark of generation time and browser memory. Never fails on the
// numbers: they depend on the machine. See "Benchmark" in README.md.
//
//   npm run bench                      default profiles
//   npm run bench -- 512x90 1024x360   custom profiles (size x frames)
//
// BENCH_ZIP=<path>   model to measure instead of the generated one
// BENCH_REPEAT=<n>   jobs in the same tab for the leak check (0 skips it)
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { crc32, deflateSync } from 'node:zlib';
import JSZip from 'jszip';
import { preview } from 'vite';
import { findChromium } from './findChromium.mjs';

const DEFAULT_PROFILES = ['512x90', '1024x180', '1024x360'];
const LEAK_PROFILE = '1024x180';
const JOB_TIMEOUT = 10 * 60_000;

const run = promisify(execFile);
const delay = (ms) => new Promise((done) => setTimeout(done, ms));

function parseProfile(text) {
  const match = /^(\d+)x(\d+)$/.exec(text);
  if (!match)
    throw new Error(`Invalid profile "${text}", expected SIZExFRAMES`);
  return { name: text, size: Number(match[1]), frames: Number(match[2]) };
}

function png(size) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), out.length - 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  // A gradient with a checker pattern: enough colors to work the quantizer.
  const rows = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * (size * 3 + 1) + 1 + x * 3;
      const dark = ((x >> 6) + (y >> 6)) % 2 ? 0.6 : 1;
      rows[i] = ((x * 255) / size) * dark;
      rows[i + 1] = ((y * 255) / size) * dark;
      rows[i + 2] = 180 * dark;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// A textured torus: about 40k triangles, generated so no asset is needed.
async function torusZip() {
  const [major, minor] = [200, 100];
  const lines = ['mtllib model.mtl', 'usemtl painted'];
  for (let i = 0; i <= major; i++) {
    const a = (i / major) * Math.PI * 2;
    for (let j = 0; j <= minor; j++) {
      const b = (j / minor) * Math.PI * 2;
      const r = 1 + 0.4 * Math.cos(b);
      lines.push(
        `v ${r * Math.cos(a)} ${0.4 * Math.sin(b)} ${r * Math.sin(a)}`,
        `vt ${(i / major) * 4} ${j / minor}`,
      );
    }
  }
  const at = (i, j) => i * (minor + 1) + j + 1;
  for (let i = 0; i < major; i++) {
    for (let j = 0; j < minor; j++) {
      const quad = [at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)];
      lines.push(`f ${quad.map((v) => `${v}/${v}`).join(' ')}`);
    }
  }
  const zip = new JSZip();
  zip.file('model.obj', `${lines.join('\n')}\n`);
  zip.file('model.mtl', 'newmtl painted\nKd 1 1 1\nmap_Kd texture.png\n');
  zip.file('texture.png', png(1024));
  return zip.generateAsync({ type: 'nodebuffer' });
}

// Private memory where the platform reports it; resident memory on macOS.
async function readMemoryMiB(pids) {
  if (process.platform === 'win32') {
    const { stdout } = await run('powershell.exe', [
      '-NoProfile',
      '-Command',
      `(Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | Measure-Object PrivateMemorySize64 -Sum).Sum`,
    ]);
    return Number(stdout) / 2 ** 20;
  }
  if (process.platform === 'linux') {
    let kib = 0;
    for (const pid of pids) {
      // A process may exit between being listed and being read.
      const rollup = await readFile(`/proc/${pid}/smaps_rollup`, 'utf8').catch(
        () => '',
      );
      for (const [, value] of rollup.matchAll(/^Private_\w+:\s+(\d+)/gm))
        kib += Number(value);
    }
    return kib / 1024;
  }
  const { stdout } = await run('ps', ['-o', 'rss=', '-p', pids.join(',')]);
  return stdout.split(/\s+/).reduce((sum, kib) => sum + Number(kib), 0) / 1024;
}

// Starting the helper process can fail now and then on a loaded machine.
async function memoryMiB(pids) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await readMemoryMiB(pids);
    } catch (error) {
      if (attempt === 5) throw error;
      await delay(500 * attempt);
    }
  }
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = fail;
  });
  let id = 0;
  const pending = new Map();
  const failAll = (reason) => {
    for (const { fail } of pending.values()) fail(new Error(reason));
    pending.clear();
  };
  socket.onclose = () => failAll('browser connection closed');
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Inspector.targetCrashed') failAll('tab crashed');
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.fail(new Error(message.error.message));
    else request.done(message.result);
  };
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      pending.set(++id, { done, fail });
      socket.send(JSON.stringify({ id, method, params }));
    });
  return { send, close: () => socket.close() };
}

/** A new browser with its own profile, with the model loaded and ready. */
async function withBrowser({ chromium, url, zip, profile }, use) {
  const userData = await mkdtemp(join(tmpdir(), 'mti-bench-profile-'));
  const child = spawn(
    chromium,
    [
      '--headless',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--enable-unsafe-swiftshader',
      '--remote-debugging-port=0',
      `--user-data-dir=${userData}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const exited = new Promise((done) => child.once('exit', done));
  let page;
  let browser;
  try {
    let lines;
    for (let i = 0; i < 100 && !lines?.[1]; i++) {
      await delay(100);
      lines = await readFile(join(userData, 'DevToolsActivePort'), 'utf8')
        .then((text) => text.split('\n'))
        .catch(() => undefined);
    }
    if (!lines?.[1])
      throw new Error('Chromium did not expose a debugging port');
    const [port, path] = lines;
    browser = await connect(`ws://127.0.0.1:${port}${path}`);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    page = await connect(
      targets.find((target) => target.type === 'page').webSocketDebuggerUrl,
    );

    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await page.send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (exceptionDetails) throw new Error(exceptionDetails.text);
      return result.value;
    };
    const wait = async (expression, label) => {
      const end = Date.now() + 60_000;
      while (!(await evaluate(expression))) {
        if (Date.now() > end) throw new Error(`Timed out: ${label}`);
        await delay(100);
      }
    };
    const memory = async () => {
      const { processInfo } = await browser.send('SystemInfo.getProcessInfo');
      return memoryMiB(processInfo.map((info) => info.id));
    };

    await page.send('Page.enable');
    await page.send('Inspector.enable');
    await page.send('Page.navigate', { url });
    await wait("!!document.querySelector('#model-zip')", 'app load');
    const config = {
      version: 2,
      animation: { totalFrames: profile.frames },
      output: { width: profile.size, height: profile.size },
    };
    await evaluate(
      `localStorage.setItem('appConfig', ${JSON.stringify(JSON.stringify(config))})`,
    );
    await page.send('Page.reload');
    await delay(500);
    await wait("!!document.querySelector('#model-zip')", 'app reload');
    const { root } = await page.send('DOM.getDocument');
    const { nodeId } = await page.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '#model-zip',
    });
    await page.send('DOM.setFileInputFiles', { nodeId, files: [zip] });
    const button = "document.querySelector('.mti-button--primary')";
    await wait(`!!${button} && !${button}.disabled`, 'preview ready');

    const generate = async () => {
      const link = `document.querySelector('a[download$=".gif"]')`;
      const before = await evaluate(`${link}?.href ?? ''`);
      let peak = await memory();
      const start = Date.now();
      await evaluate(`${button}.click()`);
      for (;;) {
        // The alert is read only while there is no new result.
        const state = await evaluate(
          `(${link}?.href ?? '') !== ${JSON.stringify(before)} && ${link} ? 'ok' : document.querySelector('[role=alert]')?.innerText ?? ''`,
        );
        if (state === 'ok') break;
        if (state && !state.includes('PNG and GIF are ready'))
          throw new Error(state);
        if (Date.now() - start > JOB_TIMEOUT) throw new Error('job timed out');
        peak = Math.max(peak, await memory());
      }
      const seconds = (Date.now() - start) / 1000;
      const gifBytes = await evaluate(
        `fetch(${link}.href).then((r) => r.blob()).then((b) => b.size)`,
      );
      return { seconds, peak, gifBytes };
    };
    const settled = async () => {
      await delay(2000);
      await page.send('HeapProfiler.collectGarbage');
      await delay(1000);
      return memory();
    };
    return await use({ generate, settled, memory });
  } finally {
    await browser?.send('Browser.close').catch(() => child.kill());
    if (!browser) child.kill();
    page?.close();
    browser?.close();
    await exited;
    await rm(userData, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  }
}

const profiles = (
  process.argv.length > 2 ? process.argv.slice(2) : DEFAULT_PROFILES
).map(parseProfile);
const repeat = Number(process.env.BENCH_REPEAT ?? 5);
const chromium = findChromium();
const temp = await mkdtemp(join(tmpdir(), 'mti-bench-'));
let server;
try {
  let zip = process.env.BENCH_ZIP && resolve(process.env.BENCH_ZIP);
  if (!zip) {
    zip = join(temp, 'torus.zip');
    await writeFile(zip, await torusZip());
  }
  server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  const report = {
    date: new Date().toISOString(),
    platform: `${process.platform} ${process.arch}`,
    cpu: cpus()[0]?.model,
    memoryGiB: Math.round(totalmem() / 2 ** 30),
    model: process.env.BENCH_ZIP ? 'custom' : 'generated torus',
    profiles: [],
    repeated: null,
  };
  const save = () =>
    writeFile('bench-results.json', `${JSON.stringify(report, null, 2)}\n`);

  for (const profile of profiles) {
    console.log(`Running ${profile.name}...`);
    const row = await withBrowser(
      { chromium, url, zip, profile },
      async ({ generate, memory }) => {
        const idle = await memory();
        const { seconds, peak, gifBytes } = await generate();
        return {
          profile: profile.name,
          seconds: Math.round(seconds),
          idleMiB: Math.round(idle),
          peakMiB: Math.round(peak),
          gifMiB: Number((gifBytes / 2 ** 20).toFixed(1)),
        };
      },
    ).catch((error) => ({ profile: profile.name, error: error.message }));
    report.profiles.push(row);
    await save();
  }
  console.table(report.profiles);

  if (repeat > 0) {
    console.log(`Running ${repeat} jobs in one tab at ${LEAK_PROFILE}...`);
    report.repeated = await withBrowser(
      { chromium, url, zip, profile: parseProfile(LEAK_PROFILE) },
      async ({ generate, settled }) => {
        const jobs = [];
        for (let job = 1; job <= repeat; job++) {
          await generate();
          jobs.push({ job, settledMiB: Math.round(await settled()) });
        }
        return jobs;
      },
    ).catch((error) => ({ error: error.message }));
    await save();
    console.table(report.repeated);
  }
  console.log('Saved bench-results.json');
  // Only a job that could not run is an error, never a slow or heavy one.
  if (report.profiles.some((row) => row.error) || report.repeated?.error)
    process.exitCode = 1;
} finally {
  await server?.close();
  await rm(temp, { recursive: true, force: true });
}
