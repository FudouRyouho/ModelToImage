import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import JSZip from 'jszip';

// CHROMIUM_PATH wins; otherwise the usual install paths are tried.
function findChromium() {
  const override = process.env.CHROMIUM_PATH;
  const candidates = override
    ? [override]
    : [
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/usr/bin/google-chrome',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      ];
  const found = candidates.find((path) => existsSync(path));
  if (!found) {
    console.error(
      `Chromium not found. Tried: ${candidates.join(', ')}. Set CHROMIUM_PATH to a Chromium or Chrome executable.`,
    );
    process.exit(1);
  }
  return found;
}

// Unlocked outputs: the approximate output gate needs a 128:1 proportion.
process.env.MTI_MAX_OUTPUT_SIZE = '2048';
const chromium = findChromium();
const temp = await mkdtemp(join(tmpdir(), 'mti-ui-smoke-'));
let browser;
let server;
let socket;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  const zip = new JSZip();
  zip.file('triangle.obj', 'v 0 1 0\nv -1 -1 0\nv 1 -1 0\nf 1 2 3\n');
  const valid = join(temp, 'model.zip');
  const invalid = join(temp, 'invalid.zip');
  const textured = join(temp, 'textured.zip');
  const texturedZip = new JSZip();
  texturedZip.file(
    'model.obj',
    'mtllib material.mtl\nv 0 1 0\nv -1 -1 0\nv 1 -1 0\nvt 0.5 1\nvt 0 0\nvt 1 0\nusemtl painted\nf 1/1 2/2 3/3\n',
  );
  texturedZip.file(
    'material.mtl',
    'newmtl painted\nKd 1 1 1\nmap_Kd texture.png\n',
  );
  texturedZip.file(
    'texture.png',
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=',
      'base64',
    ),
  );
  await writeFile(
    textured,
    await texturedZip.generateAsync({ type: 'nodebuffer' }),
  );
  const cubeZips = {};
  for (const [name, k] of [
    ['unit', 1],
    ['huge', 1000],
    ['tiny', 0.001],
  ]) {
    // Axis-aligned cube centered away from the origin, edge length k.
    const h = k / 2;
    const cx = 3 * k;
    const v = [];
    for (const x of [-h, h])
      for (const y of [-h, h])
        for (const z of [-h, h]) v.push(`v ${cx + x} ${y} ${z}`);
    const faces = [
      '1 2 4 3',
      '5 7 8 6',
      '1 5 6 2',
      '3 4 8 7',
      '1 3 7 5',
      '2 6 8 4',
    ];
    const cube = new JSZip();
    cube.file(
      'cube.obj',
      `${v.join('\n')}\n${faces.map((f) => `f ${f}`).join('\n')}\n`,
    );
    cubeZips[name] = join(temp, `cube-${name}.zip`);
    await writeFile(
      cubeZips[name],
      await cube.generateAsync({ type: 'nodebuffer' }),
    );
  }
  await writeFile(valid, await zip.generateAsync({ type: 'nodebuffer' }));
  await writeFile(invalid, 'not a zip');
  server = await createServer({
    configFile: false,
    cacheDir: join(temp, 'vite-cache'),
    plugins: [
      {
        name: 'smoke-fixture',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (req.url !== '/smoke-fixture') return next();
            res.setHeader('Content-Type', 'text/html');
            res.end(
              '<!doctype html><html><head></head><body><div id="fixture"></div></body></html>',
            );
          });
        },
        resolveId(id) {
          if (id === 'virtual:smoke-fixture') return '\0virtual:smoke-fixture';
        },
        load(id) {
          if (id === '\0virtual:smoke-fixture')
            return `import React from 'react'; import {createRoot} from 'react-dom/client'; import App from '/app/root.tsx'; export function mount(host) { const root = createRoot(host); root.render(React.createElement(App)); return root; }`;
        },
      },
    ],
    resolve: { tsconfigPaths: true },
    envPrefix: ['VITE_', 'MTI_'],
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  });
  await server.listen();
  const address = server.httpServer.address();
  browser = spawn(
    chromium,
    [
      '--headless',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--enable-unsafe-swiftshader',
      '--remote-debugging-port=0',
      `--user-data-dir=${join(temp, 'profile')}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    try {
      port = Number(
        (
          await readFile(join(temp, 'profile/DevToolsActivePort'), 'utf8')
        ).split('\n')[0],
      );
    } catch {
      await delay(100);
    }
  }
  assert.ok(port, 'Chromium did not expose a debugging port');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  socket = new WebSocket(
    targets.find((target) => target.type === 'page').webSocketDebuggerUrl,
  );
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let id = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  };
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const next = ++id;
      pending.set(next, { resolve, reject });
      socket.send(JSON.stringify({ id: next, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await cdp('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails)
      throw new Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text,
      );
    return result.result.value;
  };
  const wait = async (expression, label, timeout = 30000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw new Error(
      `Timed out: ${label}; body: ${await evaluate('document.body.innerText')}`,
    );
  };
  const check = async (name, expression) => {
    assert.equal(await evaluate(expression), true, name);
    console.log(`PASS ${name}`);
  };
  const upload = async (path) => {
    const { root } = await cdp('DOM.getDocument');
    const { nodeId } = await cdp('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '#model-zip',
    });
    await cdp('DOM.setFileInputFiles', { nodeId, files: [path] });
  };
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp('Page.navigate', { url: `http://127.0.0.1:${address.port}/` });
  await wait("!!document.querySelector('#model-zip')", 'SPA load');
  const currentCanvasAfterFrames = `(async (selector, requireReady = false, timeout = 10000) => {
    const end = performance.now() + timeout;
    do {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const canvas = document.querySelector(selector);
      const ready = !requireReady || document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready');
      if (ready && canvas?.isConnected && canvas === document.querySelector(selector)) return canvas;
      await new Promise(resolve => setTimeout(resolve, 100));
    } while (performance.now() < end);
    throw new Error('Timed out waiting for attached current canvas after render frames: ' + selector);
  })`;
  assert.equal(
    await evaluate(`(async () => {
      const host = document.createElement('div');
      const original = document.createElement('canvas');
      host.id = 'canvas-remount-test';
      host.append(original);
      document.body.append(host);
      requestAnimationFrame(() => original.replaceWith(document.createElement('canvas')));
      const result = await ${currentCanvasAfterFrames}('#canvas-remount-test canvas');
      const current = host.querySelector('canvas');
      const ok = result === current && result.isConnected && result !== original;
      host.remove();
      return ok;
    })()`),
    true,
    'canvas capture follows a replacement across render frames',
  );
  console.log('PASS canvas capture follows a replacement across render frames');
  assert.match(
    await evaluate(`(async () => {
      try { await ${currentCanvasAfterFrames}('#missing-canvas-test', false, 100); }
      catch (error) { return error.message; }
      return '';
    })()`),
    /Timed out waiting for attached current canvas after render frames: #missing-canvas-test/,
    'missing canvas fails after a bounded wait',
  );
  console.log('PASS missing canvas fails after a bounded wait');
  await check(
    'workspace tabs and initial input',
    `(() => { const tabs = [...document.querySelectorAll('[role=tab]')]; return tabs.map(t => t.textContent.trim()).join(',') === 'Scene,Input,Output' && tabs[1].getAttribute('aria-selected') === 'true' && !!document.querySelector('#model-zip').getClientRects().length; })()`,
  );
  await evaluate(
    `document.querySelector('[role=tab][aria-selected=true]').focus()`,
  );
  await cdp('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'ArrowRight',
    code: 'ArrowRight',
  });
  await cdp('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'ArrowRight',
    code: 'ArrowRight',
  });
  await check(
    'tabs keyboard navigation',
    `document.activeElement.textContent.trim() === 'Output' && document.activeElement.getAttribute('aria-selected') === 'true' && !document.querySelector('#model-zip').getClientRects().length`,
  );
  await evaluate(`document.querySelectorAll('[role=tab]')[0].click()`);
  await check(
    'scene is an honest placeholder',
    `document.querySelector('[role=tabpanel]:not([hidden])').textContent.includes('not available')`,
  );
  await evaluate(`document.querySelectorAll('[role=tab]')[1].click()`);
  await check(
    'inspector aligned compact rows',
    `(() => { const row = document.querySelector('.mti-settings input[type=number]').parentElement; const [label, field, reset] = [...row.children].map(el => el.getBoundingClientRect()); return Math.abs(label.y + label.height/2 - field.y - field.height/2) < 2 && reset.width <= 36 && field.x > label.x; })()`,
  );
  await check(
    'inspector has no heavy separators',
    `![...document.querySelectorAll('.mti-settings *')].some(el => el.className?.toString().includes('h-[1px]'))`,
  );
  await evaluate(`document.querySelectorAll('[role=tab]')[2].click()`);
  await check(
    'Output selected before header picker',
    `document.querySelector('[role=tab][aria-selected=true]').textContent.trim() === 'Output'`,
  );
  await evaluate(
    `window.__zipPicker = null; const zip = document.querySelector('#model-zip'); zip.click = () => { window.__zipPicker = { tab: document.querySelector('[role=tab][aria-selected=true]').textContent.trim(), visible: zip.getClientRects().length > 0 }; }; document.querySelector('.mti-topbar .mti-button').click();`,
  );
  await check(
    'header Choose ZIP reveals Input before picker',
    `window.__zipPicker?.tab === 'Input' && window.__zipPicker.visible === true`,
  );
  await evaluate(`delete document.querySelector('#model-zip').click`);
  await evaluate(
    `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = true)`,
  );
  await check(
    'settings controls have associated labels and named resets',
    `(() => {
    const settings = document.querySelector('.mti-settings');
    const inputs = [...settings.querySelectorAll('input[type=number], input[type=color], input[type=checkbox]')];
    const buttons = [...settings.querySelectorAll('.mti-legacy-button')];
    const select = settings.querySelector('[aria-haspopup=listbox]');
    return inputs.length > 5 && inputs.every(input => input.labels?.length && [...input.labels].some(label => label.textContent.trim())) && buttons.length > 5 && buttons.every(button => button.getAttribute('aria-label')?.startsWith('Reset ')) && select.getAttribute('aria-labelledby')?.split(' ').some(id => document.getElementById(id)?.textContent.trim() === 'Rotation Axis');
  })()`,
  );
  await check(
    'vector labels include group and axis',
    `(() => {
    const model = [...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes('Model'));
    const inputs = [...model.querySelectorAll('input[type=number]')].slice(0, 3);
    return inputs.length === 3 && inputs.every((input, i) => [...input.labels].some(label => label.textContent.trim() === 'Position ' + 'XYZ'[i]));
  })()`,
  );
  const sectionByName = (name) =>
    `[...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes(${JSON.stringify(name)}))`;
  const labelsOf = (name) =>
    `[...${sectionByName(name)}.querySelectorAll('label')].map(l => l.textContent.trim())`;
  await check(
    'removed controls are gone from the inspector',
    `(() => {
    const model = ${labelsOf('Model')};
    const camera = ${labelsOf('Camera')};
    const scene = ${labelsOf('Scene')};
    return !${sectionByName('Preview')} && !/Fog/i.test(document.querySelector('.mti-settings').innerText) && !scene.some(l => /Fog/i.test(l)) && !model.some(l => l.startsWith('Scale')) && model.includes('Default Size') && !camera.some(l => l.startsWith('Position')) && camera.includes('FOV');
  })()`,
  );
  const aspectControls = `(() => { const camera = ${sectionByName('Camera')}; const byLabel = (selector, text) => [...camera.querySelectorAll(selector)].find(i => [...i.labels].some(l => l.textContent.trim() === text)); return { box: byLabel('input[type=checkbox]', 'Match output aspect'), field: byLabel('input[type=number]', 'Aspect'), reset: camera.querySelector('button[aria-label="Reset Aspect"]') }; })()`;
  await check(
    'aspect is automatic by default with the field disabled',
    `(() => { const { box, field } = ${aspectControls}; return !!box && box.checked && !!field && field.disabled; })()`,
  );
  await evaluate(`${aspectControls}.box.click()`);
  await check(
    'unchecking Match output aspect enables the field seeded with the output ratio',
    `(() => { const { box, field } = ${aspectControls}; return !box.checked && !field.disabled && field.value === '1'; })()`,
  );
  await evaluate(`${aspectControls}.reset.click()`);
  await check(
    'aspect reset restores automatic matching',
    `(() => { const { box, field } = ${aspectControls}; return box.checked && field.disabled; })()`,
  );
  await wait(
    `!!document.querySelector('[role=alert] button[aria-label="Cerrar"]')`,
    'aspect reset notification',
  );
  await evaluate(
    `document.querySelector('[role=alert] button[aria-label="Cerrar"]').click()`,
  );
  await wait(
    `!document.querySelector('[role=alert]')`,
    'aspect reset notification dismissed',
  );
  await evaluate(
    `(() => { const input = document.querySelector('.mti-settings input[type=number]'); window.originalSetting = input.value; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '80'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
  );
  await check(
    'number input updates',
    `document.querySelector('.mti-settings input[type=number]').value === '80'`,
  );
  await evaluate(
    `document.querySelector('.mti-settings input[type=number] + button').click()`,
  );
  await check(
    'number reset restores value',
    `document.querySelector('.mti-settings input[type=number]').value === window.originalSetting`,
  );
  await wait(
    `!!document.querySelector('[role=alert] button[aria-label="Cerrar"]')`,
    'reset notification',
  );
  await evaluate(
    `document.querySelector('[role=alert] button[aria-label="Cerrar"]').click()`,
  );
  await wait(
    `!document.querySelector('[role=alert]')`,
    'reset notification dismissed',
  );
  const numberInputByLabel = (label, index = 0) =>
    `[...document.querySelectorAll('.mti-settings input[type=number]')].filter(input => [...input.labels].some(l => l.textContent.trim() === ${JSON.stringify(label)}))[${index}]`;
  const typeAndBlur = (label, index, text) =>
    evaluate(
      `(() => { const input = ${numberInputByLabel(label, index)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)}); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); })()`,
    );
  for (const [name, label, index, typed, expected] of [
    ['ambient intensity clamps on blur', 'Intensity', 0, '10', '3'],
    ['directional intensity clamps on blur', 'Intensity', 1, '99', '5'],
    ['FPS clamps on blur', 'FPS', 0, '500', '50'],
    ['FPS clamps low values on blur', 'FPS', 0, '0', '1'],
  ]) {
    await typeAndBlur(label, index, typed);
    await wait(
      `${numberInputByLabel(label, index)}.value === ${JSON.stringify(expected)}`,
      name,
    );
    console.log(`PASS ${name}`);
  }
  await evaluate(
    `(() => { const input = [...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes('Model')).querySelectorAll('input[type=number]')[0]; window.vectorOriginal = input.value; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '12'); input.dispatchEvent(new Event('input', {bubbles:true})); })()`,
  );
  await check(
    'vector input updates',
    `[...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes('Model')).querySelectorAll('input[type=number]')[0].value === '12'`,
  );
  await evaluate(
    `[...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes('Model')).querySelectorAll('input[type=number]')[0].nextElementSibling.click()`,
  );
  await check(
    'vector axis reset restores value',
    `[...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes('Model')).querySelectorAll('input[type=number]')[0].value === window.vectorOriginal`,
  );
  await evaluate(
    `(() => { const input = document.querySelector('.mti-settings input[type=color]'); window.colorOriginal = input.value; const next = input.value === '#123456' ? '#654321' : '#123456'; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, next); input.dispatchEvent(new Event('input', {bubbles:true})); input.dispatchEvent(new Event('change', {bubbles:true})); })()`,
  );
  await check(
    'color input updates',
    `document.querySelector('.mti-settings input[type=color]').value !== window.colorOriginal`,
  );
  await evaluate(
    `document.querySelector('.mti-settings input[type=color] + button').click()`,
  );
  await check(
    'color reset restores value',
    `document.querySelector('.mti-settings input[type=color]').value === window.colorOriginal`,
  );
  await wait(
    `!!document.querySelector('[role=alert] button[aria-label="Cerrar"]')`,
    'color reset notification',
  );
  await evaluate(
    `document.querySelector('[role=alert] button[aria-label="Cerrar"]').click()`,
  );
  await wait(
    `!document.querySelector('[role=alert]')`,
    'color reset notification dismissed',
  );
  await evaluate(
    `window.checkedBefore = ([...document.querySelectorAll('.mti-settings input[type=checkbox]')].find(i => [...i.labels].some(l => l.textContent.trim() === 'Auto rotate preview'))).checked; ([...document.querySelectorAll('.mti-settings input[type=checkbox]')].find(i => [...i.labels].some(l => l.textContent.trim() === 'Auto rotate preview'))).labels[0].click()`,
  );
  await check(
    'checkbox label toggles setting',
    `([...document.querySelectorAll('.mti-settings input[type=checkbox]')].find(i => [...i.labels].some(l => l.textContent.trim() === 'Auto rotate preview'))).checked !== window.checkedBefore`,
  );
  await evaluate(
    `([...document.querySelectorAll('.mti-settings input[type=checkbox]')].find(i => [...i.labels].some(l => l.textContent.trim() === 'Auto rotate preview'))).labels[0].click()`,
  );
  for (const scheme of ['light', 'dark', 'forced']) {
    await cdp('Emulation.setEmulatedMedia', {
      features: [
        {
          name: scheme === 'forced' ? 'forced-colors' : 'prefers-color-scheme',
          value: scheme === 'forced' ? 'active' : scheme,
        },
      ],
    });
    await evaluate(
      `document.querySelector('.mti-settings [aria-haspopup=listbox]').click()`,
    );
    await wait(
      `!!document.querySelector('[role=listbox] [role=option]')`,
      `${scheme} popup`,
    );
    await check(
      `${scheme} popup options visible`,
      `(() => { const list = document.querySelector('[role=listbox]'); const option = list.querySelector('[role=option]'); const a = getComputedStyle(list), b = getComputedStyle(option); return !!list.getClientRects().length && b.color !== a.backgroundColor && a.borderTopStyle !== 'none'; })()`,
    );
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
    });
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Escape',
      code: 'Escape',
    });
    await wait(`!document.querySelector('[role=listbox]')`, 'popup closed');
  }
  await evaluate(
    `document.querySelector('.mti-settings [aria-haspopup=listbox]').focus()`,
  );
  for (const key of ['ArrowDown', 'End', 'Enter']) {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key });
  }
  await check(
    'keyboard selects rotation axis',
    `document.querySelector('.mti-settings [aria-haspopup=listbox]').textContent.trim() === 'z'`,
  );
  for (const scheme of ['light', 'dark']) {
    await cdp('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: scheme }],
    });
    await evaluate(
      `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = true)`,
    );
    await check(
      `${scheme} settings controls have visible contrast`,
      `(() => {
      const fields = [...document.querySelectorAll('.mti-settings input[type=number]')];
      const button = document.querySelector('.mti-settings input[type=number] + button');
      const select = document.querySelector('.mti-settings [aria-haspopup=listbox]');
      const pixel = color => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const ctx = canvas.getContext('2d'); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); };
      const contrast = (a, b) => { const lum = c => pixel(c).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0); const x = lum(a), y = lum(b); return (Math.max(x,y) + .05) / (Math.min(x,y) + .05); };
      return fields.length > 3 && button && select && [...fields, button, select].every(el => { const s = getComputedStyle(el); return el.getClientRects().length && contrast(s.color, s.backgroundColor) >= 4.5; });
    })()`,
    );
  }
  await cdp('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  await check(
    'forced colors selected segment and fields remain visible',
    `(() => {
    const selected = document.querySelector('.mti-segmented [aria-pressed=true]');
    const field = document.querySelector('.mti-settings input[type=number]');
    const a = getComputedStyle(selected), b = getComputedStyle(field);
    return a.color !== a.backgroundColor && b.color !== b.backgroundColor && b.borderTopStyle !== 'none' && b.borderTopColor !== b.backgroundColor;
  })()`,
  );
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  await check(
    'empty state',
    "document.body.innerText.includes('Preview your OBJ') && document.querySelector('.mti-segmented button:last-child').disabled && document.querySelector('.mti-button--primary').disabled",
  );
  await check(
    'wide no horizontal overflow',
    'document.documentElement.scrollWidth <= innerWidth',
  );
  const layout = `(() => {
    const wb = document.querySelector('.mti-workbench').getBoundingClientRect();
    const st = document.querySelector('.mti-settings');
    return { doc: document.documentElement.scrollHeight, wb: wb.height, scrollable: st.scrollHeight > st.clientHeight, overflowY: getComputedStyle(st).overflowY };
  })()`;
  await evaluate(
    `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = false)`,
  );
  const collapsed = await evaluate(layout);
  await evaluate(
    `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = true)`,
  );
  const expanded = await evaluate(layout);
  assert.ok(
    expanded.doc <= collapsed.doc && Math.abs(expanded.wb - collapsed.wb) <= 1,
    `expanding settings changed page height: ${JSON.stringify({ collapsed, expanded })}`,
  );
  assert.ok(
    expanded.scrollable && ['auto', 'scroll'].includes(expanded.overflowY),
    `inspector lacks own vertical scroll: ${JSON.stringify(expanded)}`,
  );
  await check(
    'inspector scrolls independently and last control is reachable',
    `(() => {
    const st = document.querySelector('.mti-settings');
    st.scrollTop = st.scrollHeight;
    const last = [...st.querySelectorAll('input, button')].filter(el => el.getClientRects().length).pop();
    const r = last.getBoundingClientRect(), b = st.getBoundingClientRect();
    const ok = st.scrollTop > 0 && scrollY === 0 && r.bottom <= b.bottom + 1 && r.top >= b.top;
    st.scrollTop = 0;
    return ok;
  })()`,
  );
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await delay(300);
  await check(
    'narrow inspector grows with page and is not clipped',
    `(() => { const st = document.querySelector('.mti-settings'); return st.scrollHeight <= st.clientHeight + 1 && getComputedStyle(st).overflowY === 'visible'; })()`,
  );
  await check(
    'narrow no horizontal overflow',
    'document.documentElement.scrollWidth <= innerWidth',
  );
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await evaluate(
    `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = false)`,
  );
  await upload(invalid);
  await wait("!!document.querySelector('[role=alert]')", 'invalid ZIP error');
  await check(
    'invalid ZIP rejected without results',
    "!!document.querySelector('[role=alert]') && !document.querySelector('.mti-results') && document.querySelector('.mti-button--primary').disabled && document.body.innerText.includes('Choose another ZIP.') && !document.body.innerText.includes('adjust settings') && !document.body.innerText.includes('Wait for the preview')",
  );
  // Preview renderer failure: generation stays blocked with recovery guidance.
  await evaluate(`(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    window.restorePreviewContext = () => { HTMLCanvasElement.prototype.getContext = getContext; };
    HTMLCanvasElement.prototype.getContext = function (...args) {
      return this.getAttribute('aria-label') === 'Interactive model preview' ? null : getContext.apply(this, args);
    };
  })()`);
  await upload(valid);
  await wait(
    `document.querySelector('[role=alert] h2')?.textContent === 'Unable to start preview'`,
    'preview renderer failure alert',
  );
  await evaluate('window.restorePreviewContext()');
  await check(
    'preview renderer failure blocks generation with recovery guidance',
    `document.querySelector('.mti-button--primary').disabled && document.body.innerText.includes('The preview could not start') && document.body.innerText.includes('Reload the page or try again.') && !document.body.innerText.includes('adjust settings') && !document.body.innerText.includes('Wait for the preview') && !document.querySelector('canvas[aria-label="Model render"]')`,
  );
  await upload(valid);
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'preview ready',
  );
  await check(
    'valid OBJ preview without GIF generation',
    "!!document.querySelector('canvas[aria-label=\"Interactive model preview\"]') && document.querySelector('.mti-segmented button:last-child').disabled && !document.querySelector('.mti-results') && !document.querySelector('[role=alert]')",
  );
  // Exercise replacement while the new model's blob load is held.
  const replacementReady = `(() => {
    const canvas = document.querySelector('canvas[aria-label="Interactive model preview"]');
    return window.replacementChange && !window.replacementOld.isConnected && canvas?.isConnected && canvas !== window.replacementOld && !!document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready');
  })()`;
  const prepareReplacement = async () => {
    await evaluate(`(() => {
      window.replacementOld = document.querySelector('canvas[aria-label="Interactive model preview"]');
      if (!window.replacementOld?.isConnected) throw new Error('Replacement requires an attached old canvas');
      window.replacementChange = false;
      window.replacementStaleReady = null;
      document.querySelector('#model-zip').addEventListener('change', () => {
        window.replacementOldStatusReady = !!document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready');
        window.replacementStaleReady = ${replacementReady};
        window.replacementChange = true;
      }, {capture: true, once: true});
    })()`);
  };
  const replacePreview = async (path) => {
    await prepareReplacement();
    await upload(path);
    await wait(replacementReady, 'replacement preview ready');
  };
  await prepareReplacement();
  await evaluate(`(() => {
    window.replacementPending = [];
    const fetchReal = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await fetchReal(...args);
      if ((args[0] instanceof Request ? args[0].url : String(args[0])).startsWith('blob:')) await new Promise(resolve => window.replacementPending.push(resolve));
      return response;
    };
    window.replacementRestoreFetch = () => { window.fetch = fetchReal; };
  })()`);
  await upload(cubeZips.unit);
  await wait(
    'window.replacementChange && window.replacementPending.length === 1 && !window.replacementOld.isConnected',
    'replacement load held after old canvas detached',
  );
  await check(
    'old ready status is present when replacement change begins',
    'window.replacementOldStatusReady',
  );
  await check(
    'replacement does not accept stale ready during change',
    'window.replacementStaleReady === false',
  );
  await check(
    'replacement remains loading while new model is held',
    `!${replacementReady} && !document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')`,
  );
  await check(
    'generation is unavailable while preview model is loading',
    `document.querySelector('.mti-button--primary').disabled && document.body.innerText.includes('Wait for the preview to be ready before generating.')`,
  );
  await evaluate(
    'window.replacementRestoreFetch(); window.replacementPending.shift()()',
  );
  await wait(replacementReady, 'replacement canvas ready after release');
  await check(
    'replacement canvas is distinct and attached',
    `(() => { const canvas = document.querySelector('canvas[aria-label="Interactive model preview"]'); return canvas?.isConnected && canvas !== window.replacementOld; })()`,
  );
  await replacePreview(valid);
  const checkCanvasSize = async (label) => {
    const sizes = await evaluate(`(() => {
      const canvas = document.querySelector('canvas[aria-label="Interactive model preview"]');
      const stage = document.querySelector('.mti-stage');
      const c = canvas.getBoundingClientRect(), s = stage.getBoundingClientRect();
      return { width: c.width, height: c.height, stageWidth: s.width, stageHeight: s.height, bufferWidth: canvas.width, bufferHeight: canvas.height, overflow: document.documentElement.scrollWidth > innerWidth };
    })()`);
    assert.ok(
      Math.abs(sizes.width - sizes.stageWidth) <= 1 &&
        Math.abs(sizes.height - sizes.stageHeight) <= 1 &&
        sizes.bufferWidth === Math.round(sizes.width) &&
        sizes.bufferHeight === Math.round(sizes.height) &&
        !sizes.overflow,
      `${label}: ${JSON.stringify(sizes)}`,
    );
    console.log(`PASS ${label}: ${JSON.stringify(sizes)}`);
  };
  await checkCanvasSize('desktop preview fills stage');
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await delay(300);
  await checkCanvasSize('narrow preview fills stage after resize');
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await delay(300);
  await checkCanvasSize('desktop preview fills stage after resize');
  await evaluate(
    'document.querySelector(\'canvas[aria-label="Interactive model preview"]\').focus()',
  );
  const canvasImage = () =>
    evaluate(
      `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.querySelector('canvas[aria-label="Interactive model preview"]').toDataURL()))))`,
    );
  const press = async (key) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key });
  };
  const captureExpr = `(() => {
    const canvas = document.querySelector('canvas[aria-label="Interactive model preview"]');
    const gate = document.querySelector('[data-output-gate]');
    const c = canvas.getBoundingClientRect(), g = gate.getBoundingClientRect();
    return { preview: canvas.toDataURL(), gate: { x: g.x - c.x, y: g.y - c.y, w: g.width, h: g.height }, canvas: { w: canvas.width, h: canvas.height } };
  })()`;
  const compareExpr = `(async () => {
    const snap = window.snapshot;
    const load = async src => { const image = new Image(); image.src = src; await image.decode(); return image; };
    const preview = await load(snap.preview);
    const png = await load(document.querySelector('a[download$=".png"]').href);
    const scale = Math.min(1, 256 / Math.max(png.naturalWidth, png.naturalHeight));
    const cw = Math.max(1, Math.round(png.naturalWidth * scale)), ch = Math.max(1, Math.round(png.naturalHeight * scale));
    const pixels = draw => { const c = document.createElement('canvas'); c.width = cw; c.height = ch; const ctx = c.getContext('2d'); draw(ctx); return ctx.getImageData(0, 0, cw, ch).data; };
    const a = pixels(ctx => ctx.drawImage(preview, snap.gate.x, snap.gate.y, snap.gate.w, snap.gate.h, 0, 0, cw, ch));
    const b = pixels(ctx => ctx.drawImage(png, 0, 0, cw, ch));
    let intersection = 0, union = 0;
    for (let p = 3; p < a.length; p += 4) { const x = a[p] > 128, y = b[p] > 128; if (x && y) intersection++; if (x || y) union++; }
    const decoder = new ImageDecoder({data: await (await fetch(document.querySelector('a[download$=".gif"]').href)).arrayBuffer(), type: 'image/gif'});
    await decoder.tracks.ready; const {image} = await decoder.decode({frameIndex: 0});
    const gif = pixels(ctx => ctx.drawImage(image, 0, 0, cw, ch)); image.close();
    let gifDiff = 0, count = 0;
    for (let p = 0; p < b.length; p += 4) if (b[p+3] > 250) { for (let c = 0; c < 3; c++) gifDiff += Math.abs(b[p+c] - gif[p+c]); count += 3; }
    const eps = 1;
    return {
      iou: union ? intersection / union : 0, silhouettePixels: union,
      gifMeanDifference: count ? gifDiff / count : 0,
      gateInside: snap.gate.x >= -eps && snap.gate.y >= -eps && snap.gate.x + snap.gate.w <= snap.canvas.w + eps && snap.gate.y + snap.gate.h <= snap.canvas.h + eps,
      gateAspect: snap.gate.w / snap.gate.h, outputAspect: png.naturalWidth / png.naturalHeight,
      output: [png.naturalWidth, png.naturalHeight],
    };
  })()`;
  const assertTransfer = (label, m, aspect) => {
    console.log(`view transfer ${label}`, JSON.stringify(m));
    assert.ok(m.gateInside, `${label}: gate lies within the canvas`);
    assert.ok(m.silhouettePixels > 500, `${label}: silhouette present`);
    assert.ok(
      m.iou >= 0.9,
      `${label}: gate silhouette matches PNG (IoU ${m.iou})`,
    );
    assert.ok(
      m.gifMeanDifference < 25,
      `${label}: PNG equals GIF frame 0 (${m.gifMeanDifference})`,
    );
    assert.ok(
      Math.abs(m.gateAspect / (aspect ?? m.outputAspect) - 1) < 0.02,
      `${label}: gate aspect ${m.gateAspect}`,
    );
  };
  const runGateCase = async (label, aspect) => {
    await wait(
      "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
      `${label} preview ready`,
    );
    await evaluate(
      'document.querySelector(\'canvas[aria-label="Interactive model preview"]\').focus()',
    );
    await press('ArrowLeft');
    await press('+');
    await canvasImage();
    await evaluate(`window.snapshot = ${captureExpr}`);
    await evaluate("document.querySelector('.mti-button--primary').click()");
    await wait(
      `!!document.querySelector('a[download$=".png"]')`,
      `${label} generation completion`,
      120000,
    );
    assertTransfer(label, await evaluate(compareExpr), aspect);
  };
  const colorEvents = (hex) =>
    evaluate(`(() => {
    const input = document.querySelector('.mti-settings input[type=color]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(hex)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const transparentBox = `[...document.querySelectorAll('.mti-settings input[type=checkbox]')].find(i => [...i.labels].some(l => l.textContent.trim() === 'Transparent PNG background'))`;
  const closeNotification = async () => {
    await wait(
      `!!document.querySelector('[role=alert] button[aria-label="Cerrar"]')`,
      'notification',
    );
    await evaluate(
      `document.querySelector('[role=alert] button[aria-label="Cerrar"]').click()`,
    );
    await wait(
      `!document.querySelector('[role=alert]')`,
      'notification closed',
    );
  };
  // The earlier view-transfer and silhouette checks measure alpha, so they run
  // with a transparent PNG background; the background block below resets it.
  await evaluate(
    `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = true)`,
  );
  await evaluate(`${transparentBox}.click()`);
  assert.equal(await evaluate(`${transparentBox}.checked`), true);
  const beforeWheel = await canvasImage();
  const point = await evaluate(
    `(() => { const r = document.querySelector('canvas[aria-label="Interactive model preview"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
  );
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await cdp('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    ...point,
    deltaX: 0,
    deltaY: -120,
  });
  await delay(200);
  const afterWheel = await canvasImage();
  assert.notEqual(
    afterWheel,
    beforeWheel,
    'wheel zoom changes rendered pixels on fresh preview',
  );
  console.log('PASS wheel zoom changes rendered pixels on fresh preview');
  const beforeOrbit = await canvasImage();
  await press('ArrowLeft');
  const afterOrbit = await canvasImage();
  assert.notEqual(afterOrbit, beforeOrbit, 'orbit changes rendered pixels');
  console.log('PASS keyboard orbit changes rendered pixels');
  await press('+');
  const afterZoom = await canvasImage();
  assert.notEqual(afterZoom, afterOrbit, 'zoom changes rendered pixels');
  console.log('PASS keyboard zoom changes rendered pixels');
  await evaluate(`(() => {
    window.snapshot = ${captureExpr};
    window.transferPending = [];
    const original = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await original(...args);
      if ((args[0] instanceof Request ? args[0].url : String(args[0])).startsWith('blob:')) await new Promise(resolve => window.transferPending.push(resolve));
      return response;
    };
    window.releaseTransfer = () => { window.fetch = original; window.transferPending.shift()(); };
  })()`);
  await evaluate("document.querySelector('.mti-button--primary').click()");
  await wait(
    'window.transferPending.length === 1',
    'render load held after snapshot',
  );
  // Interacting after Generate must not change the captured view.
  await press('ArrowLeft');
  await press('+');
  await evaluate('window.releaseTransfer()');
  await wait(
    "document.querySelector('[role=status]') && document.querySelector('#model-zip').disabled",
    'processing lock',
  );
  await evaluate("document.querySelectorAll('[role=tab]')[0].click()");
  await check(
    'processing lock and GIF unavailable',
    "document.querySelector('#model-zip').disabled && document.querySelector('.mti-segmented button:last-child').disabled && document.querySelector('fieldset').disabled",
  );
  await wait(
    "!!(document.querySelector('.mti-results') || document.querySelector('[role=alert]'))",
    'generation completion',
    120000,
  );
  await check(
    'completion keeps user-selected Scene tab',
    "document.querySelector('[role=tab][aria-selected=true]').textContent.trim() === 'Scene' && !document.querySelector('.mti-results').getClientRects().length",
  );
  await evaluate("document.querySelectorAll('[role=tab]')[2].click()");
  await check(
    'manually selected Output tab shows downloads',
    "document.querySelector('[role=tab][aria-selected=true]').textContent.trim() === 'Output' && document.querySelector('.mti-results').getClientRects().length > 0",
  );
  await check(
    'completed PNG and GIF downloads',
    "!!document.querySelector('a[download$=\".png\"]') && !!document.querySelector('a[download$=\".gif\"]') && !document.querySelector('.mti-segmented button:last-child').disabled",
  );
  assertTransfer('square 512x512 orbit+zoom', await evaluate(compareExpr));
  await check(
    'PNG and GIF retain configured output dimensions',
    `(async () => {
      const png = document.querySelector('a[download$=".png"]').href;
      const gif = document.querySelector('a[download$=".gif"]').href;
      const image = new Image();
      image.src = png;
      await image.decode();
      const bytes = new DataView(await (await fetch(gif)).arrayBuffer());
      return image.naturalWidth === 512 && image.naturalHeight === 512 && bytes.getUint16(6, true) === 512 && bytes.getUint16(8, true) === 512;
    })()`,
  );
  await evaluate(
    "document.querySelector('.mti-segmented button:last-child').click()",
  );
  await check(
    'GIF viewport',
    "!!document.querySelector('img.mti-gif') && document.querySelector('.mti-segmented button:last-child').getAttribute('aria-pressed') === 'true'",
  );
  await upload(valid);
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'replacement ready',
  );
  await check(
    'replacement resets results and mode',
    "!document.querySelector('.mti-results') && !document.querySelector('.mti-gif') && document.querySelector('.mti-segmented button:first-child').getAttribute('aria-pressed') === 'true'",
  );
  // Portrait output keeps the preview pose and uses the output projection;
  // its narrower horizontal field can crop what the wider viewport displays.
  await typeAndBlur('Height', 0, '1024');
  await wait(
    `${numberInputByLabel('Height', 0)}.value === '1024'`,
    'portrait output height applied',
  );
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'preview ready for portrait output',
  );
  await runGateCase('portrait 512x1024 orbit+zoom');
  await evaluate(
    `[...document.querySelectorAll('.mti-settings button[aria-label="Reset Height"]')].find(b => b.previousElementSibling.value === '1024').click()`,
  );
  // Wide output in the same landscape viewport.
  await typeAndBlur('Height', 0, '256');
  await typeAndBlur('Width', 0, '1024');
  await wait(
    `${numberInputByLabel('Height', 0)}.value === '256' && ${numberInputByLabel('Width', 0)}.value === '1024'`,
    'wide output applied',
  );
  await upload(valid);
  await runGateCase('wide 1024x256 orbit+zoom');
  // Advanced aspect override changes the gate (and the render projection).
  const gateAspect = () =>
    evaluate(
      `(() => { const r = document.querySelector('[data-output-gate]').getBoundingClientRect(); return r.width / r.height; })()`,
    );
  const wideGate = await gateAspect();
  await evaluate(`${aspectControls}.box.click()`);
  await evaluate(
    `(() => { const { field } = ${aspectControls}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '1'); field.dispatchEvent(new Event('input', { bubbles: true })); field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); })()`,
  );
  await wait(
    `(() => { const r = document.querySelector('[data-output-gate]').getBoundingClientRect(); return Math.abs(r.width / r.height - 1) < 0.02; })()`,
    'override aspect 1 changes the gate',
  );
  assert.ok(wideGate > 3.5, `wide gate aspect before override ${wideGate}`);
  console.log(`PASS aspect override moves the gate ${wideGate} -> 1`);
  await upload(valid);
  await runGateCase('override aspect 1 on 1024x256 output', 1);
  await evaluate(`${aspectControls}.reset.click()`);
  await evaluate(
    `[...document.querySelectorAll('.mti-settings button[aria-label="Reset Width"]')].find(b => b.previousElementSibling.value === '1024').click()`,
  );
  await wait(
    `${numberInputByLabel('Width', 0)}.value === '512'`,
    'output width reset after wide check',
  );
  await evaluate(
    `[...document.querySelectorAll('.mti-settings button[aria-label="Reset Height"]')].find(b => b.previousElementSibling.value === '256').click()`,
  );
  await wait(
    `${numberInputByLabel('Height', 0)}.value === '512'`,
    'output height reset after wide check',
  );
  await upload(valid);
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'ready after wide check',
  );
  await check(
    'output gate overlay is inert and hidden from assistive technology',
    `(() => { const g = document.querySelector('[data-output-gate]'); const line = g.querySelector('.mti-output-gate__line'); const s = getComputedStyle(g), l = getComputedStyle(line); return g.getAttribute('aria-hidden') === 'true' && s.pointerEvents === 'none' && l.pointerEvents === 'none' && l.mixBlendMode === 'difference' && parseFloat(l.borderTopWidth) === 2 && s.outlineStyle === 'solid'; })()`,
  );
  // Contrast of the gate lines on black, white and mid-gray backgrounds:
  // the best of the white (difference) line and the black edges must reach 3:1.
  await evaluate(`${transparentBox}.click()`);
  for (const [name, color] of [
    ['black', '#000000'],
    ['white', '#ffffff'],
    ['mid-gray', '#808080'],
  ]) {
    // The canvas is opaque, so the contrast backdrop is the Background setting.
    await colorEvents(color);
    await delay(300);
    const shot = (await cdp('Page.captureScreenshot', { format: 'png' })).data;
    const contrast = await evaluate(`(async () => {
      const g = document.querySelector('[data-output-gate]').getBoundingClientRect();
      const image = new Image();
      image.src = 'data:image/png;base64,${shot}';
      await image.decode();
      const c = document.createElement('canvas'); c.width = image.naturalWidth; c.height = image.naturalHeight;
      const ctx = c.getContext('2d'); ctx.drawImage(image, 0, 0);
      const x0 = Math.round(g.x), y = Math.round(g.y + g.height / 4);
      const at = dx => [...ctx.getImageData(x0 + dx, y, 1, 1).data].slice(0, 3);
      const lum = rgb => rgb.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      const ratio = (p, q) => { const a = lum(p), b = lum(q); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); };
      const bg = at(-10);
      const samples = { outer: at(-1), white: [at(0), at(1)], inner: at(2) };
      const white = Math.min(ratio(samples.white[0], bg), ratio(samples.white[1], bg));
      const edges = Math.max(ratio(samples.outer, bg), ratio(samples.inner, bg));
      return { bg, white, edges, best: Math.max(white, edges), inView: g.bottom <= innerHeight && g.x > 10 };
    })()`);
    console.log(`gate contrast on ${name}`, JSON.stringify(contrast));
    assert.ok(contrast.inView, `${name}: gate is fully inside the viewport`);
    assert.ok(contrast.best >= 3, `${name}: gate contrast ${contrast.best}`);
  }
  await evaluate(
    `document.querySelector('.mti-settings button[aria-label="Reset Background"]').click()`,
  );
  await closeNotification();
  await evaluate(`${transparentBox}.click()`);
  await cdp('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  await check(
    'gate keeps a forced-colors fallback',
    `(() => { const g = document.querySelector('[data-output-gate]'); const line = g.querySelector('.mti-output-gate__line'); const inner = g.querySelector('.mti-output-gate__inner'); return getComputedStyle(line).mixBlendMode === 'normal' && getComputedStyle(inner).display === 'none' && getComputedStyle(g).outlineStyle === 'solid' && parseFloat(getComputedStyle(line).borderTopWidth) === 2; })()`,
  );
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  // Extreme proportion: the preview cannot widen enough, so the gate keeps its
  // exact aspect but is flagged approximate.
  await typeAndBlur('FOV', 0, '120');
  await typeAndBlur('Width', 0, '2048');
  await typeAndBlur('Height', 0, '16');
  await wait(
    `${numberInputByLabel('Width', 0)}.value === '2048' && ${numberInputByLabel('Height', 0)}.value === '16'`,
    'extreme output applied',
  );
  await wait(
    `document.querySelector('[data-output-gate]')?.dataset.exact === 'false'`,
    'approximate gate flag',
  );
  await check(
    'approximate gate is dashed, labelled and keeps the exact aspect',
    `(() => { const g = document.querySelector('[data-output-gate]'); const r = g.getBoundingClientRect(); const line = g.querySelector('.mti-output-gate__line'); return getComputedStyle(line).borderTopStyle === 'dashed' && g.title === 'Approximate output frame for this extreme proportion' && !!document.querySelector('[role=note]')?.textContent.includes('Approximate output frame') && Math.abs(r.width / r.height / 128 - 1) < 0.02; })()`,
  );
  await evaluate(
    `[...document.querySelectorAll('.mti-settings button[aria-label="Reset Width"]')].find(b => b.previousElementSibling.value === '2048').click()`,
  );
  await evaluate(
    `[...document.querySelectorAll('.mti-settings button[aria-label="Reset Height"]')].find(b => b.previousElementSibling.value === '16').click()`,
  );
  await wait(
    `${numberInputByLabel('Width', 0)}.value === '512' && ${numberInputByLabel('Height', 0)}.value === '512' && document.querySelector('[data-output-gate]')?.dataset.exact === 'true'`,
    'output reset after extreme check',
  );
  await evaluate(
    `[...document.querySelectorAll('.mti-settings button[aria-label="Reset FOV"]')].find(b => b.previousElementSibling.value === '120').click()`,
  );
  await wait(
    `${numberInputByLabel('FOV', 0)}.value === '75'`,
    'FOV reset after extreme check',
  );
  // Default Size / Model Position / native-size independence (fixed reference
  // camera): measure the alpha bounding box of the generated PNG.
  const modelSection = `[...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes('Model'))`;
  const modelInput = (label) =>
    `[...${modelSection}.querySelectorAll('input[type=number]')].find(i => [...i.labels].some(l => l.textContent.trim() === ${JSON.stringify(label)}))`;
  const setModelInput = async (label, text) => {
    await evaluate(
      `(() => { const input = ${modelInput(label)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)}); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); })()`,
    );
    await wait(
      `${modelInput(label)}.value === ${JSON.stringify(text)}`,
      `${label} set to ${text}`,
    );
  };
  const resetModelInput = async (label) => {
    await evaluate(`${modelInput(label)}.nextElementSibling.click()`);
    await wait(
      `${modelInput(label)}.value === ${JSON.stringify(label === 'Default Size' ? '1' : '0')}`,
      `${label} reset`,
    );
  };
  const pngBox = async (zipPath) => {
    await upload(zipPath);
    await wait(
      "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
      'preview ready before box render',
    );
    await evaluate("document.querySelector('.mti-button--primary').click()");
    await wait(
      `!!document.querySelector('a[download$=".png"]')`,
      'box render completion',
      120000,
    );
    return JSON.parse(
      await evaluate(`(async () => {
      const image = new Image();
      image.src = document.querySelector('a[download$=".png"]').href;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
      for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
        if (data[(y * canvas.width + x) * 4 + 3] > 0) {
          minX = Math.min(minX, x); maxX = Math.max(maxX, x);
          minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }
      }
      return JSON.stringify({ minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 });
    })()`),
    );
  };
  await evaluate(`(() => {
    const input = document.querySelector('.mti-settings input[type=color]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '#315779');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const baseBox = await pngBox(valid);
  await setModelInput('Default Size', '2');
  const bigBox = await pngBox(valid);
  assert.ok(
    bigBox.h > baseBox.h * 1.7 && bigBox.h < baseBox.h * 2.3,
    `Default Size 2 should about double the silhouette: ${JSON.stringify({ baseBox, bigBox })}`,
  );
  console.log(
    `PASS Default Size 1 -> 2 enlarges the silhouette ${baseBox.h} -> ${bigBox.h}`,
  );
  await resetModelInput('Default Size');
  await setModelInput('Position X', '0.5');
  const movedBox = await pngBox(valid);
  assert.ok(
    movedBox.cx - baseBox.cx > 90 &&
      movedBox.cx - baseBox.cx < 170 &&
      Math.abs(movedBox.cy - baseBox.cy) <= 20,
    `Position X 0.5 should shift the silhouette right: ${JSON.stringify({ baseBox, movedBox })}`,
  );
  console.log(
    `PASS Model Position X shifts the silhouette ${baseBox.cx} -> ${movedBox.cx}`,
  );
  // Real GIF decoding: every frame must keep model coverage and the opaque
  // configured background (transparency is PNG-only).
  const gifProbe = JSON.parse(
    await evaluate(`(async () => {
      const bytes = await (await fetch(document.querySelector('a[download$=".gif"]').href)).arrayBuffer();
      const decoder = new ImageDecoder({ data: bytes, type: 'image/gif' });
      await decoder.tracks.ready;
      const count = decoder.tracks.selectedTrack.frameCount;
      const bg = [0x31, 0x57, 0x79];
      const frames = [];
      let cornerOk = true;
      for (let i = 0; i < count; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        const canvas = document.createElement('canvas');
        canvas.width = image.displayWidth;
        canvas.height = image.displayHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0);
        image.close();
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let model = 0, transparent = 0, minY = Infinity, maxY = -1, sumX = 0, sumY = 0;
        for (let p = 0; p < data.length; p += 4) {
          if (data[p + 3] < 255) transparent++;
          const differs = Math.max(Math.abs(data[p] - bg[0]), Math.abs(data[p + 1] - bg[1]), Math.abs(data[p + 2] - bg[2])) > 30;
          if (differs && data[p + 3] === 255) {
            model++;
            const x = (p / 4) % canvas.width, y = Math.floor(p / 4 / canvas.width);
            sumX += x; sumY += y;
            minY = Math.min(minY, y); maxY = Math.max(maxY, y);
          }
        }
        for (let c = 0; c < 3; c++) if (Math.abs(data[c] - bg[c]) > 12) cornerOk = false;
        frames.push({ model, transparent, height: maxY - minY + 1, cx: sumX / model, cy: sumY / model });
      }
      return JSON.stringify({ count, cornerOk, frames });
    })()`),
  );
  const modelCounts = gifProbe.frames.map((f) => f.model);
  const median = [...modelCounts].sort((x, y) => x - y)[
    modelCounts.length >> 1
  ];
  const weak = gifProbe.frames
    .map((f, i) => ({ i, model: f.model }))
    .filter((f) => f.model < median * 0.5);
  assert.ok(
    gifProbe.count >= 2 && median > 1000,
    `GIF decoded: ${gifProbe.count} frames, median ${median}`,
  );
  assert.deepEqual(weak, [], `GIF frames lost model pixels (median ${median})`);
  assert.equal(
    gifProbe.frames.filter((f) => f.transparent > 0).length,
    0,
    'GIF frames are opaque',
  );
  assert.ok(gifProbe.cornerOk, 'GIF background is the configured scene color');
  const [first, quarter, half, threeQuarter] = [0, 1, 2, 3].map(
    (i) => gifProbe.frames[Math.round((i * gifProbe.count) / 4)],
  );
  console.log('GIF quarter-frame centroids', {
    first,
    quarter,
    half,
    threeQuarter,
  });
  assert.ok(
    first.cx > half.cx + 100 && quarter.cy < threeQuarter.cy - 100,
    'positioned model follows the ordered z-axis turntable',
  );
  console.log(
    `PASS GIF frames keep model coverage on an opaque configured background (${gifProbe.count} frames, median ${median}, min ${Math.min(...modelCounts)}); heights 46-48: ${gifProbe.frames.slice(46, 49).map((f) => f.height)}`,
  );
  await resetModelInput('Position X');
  const unitBox = await pngBox(cubeZips.unit);
  for (const name of ['huge', 'tiny']) {
    const box = await pngBox(cubeZips[name]);
    for (const key of ['minX', 'maxX', 'minY', 'maxY']) {
      assert.ok(
        Math.abs(box[key] - unitBox[key]) <= 3,
        `${name} cube must be framed like the unit cube (${key}): ${JSON.stringify({ unitBox, box })}`,
      );
    }
    console.log(`PASS native size ${name} is framed like a unit model`);
    await upload(cubeZips[name]);
    await wait(
      "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
      `${name} preview ready`,
    );
    const zoomPoint = await evaluate(
      `(() => { const r = document.querySelector('canvas[aria-label="Interactive model preview"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...zoomPoint });
    const before = await canvasImage();
    await cdp('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      ...zoomPoint,
      deltaX: 0,
      deltaY: -120,
    });
    await delay(300);
    const zoomedIn = await canvasImage();
    await cdp('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      ...zoomPoint,
      deltaX: 0,
      deltaY: 600,
    });
    await delay(300);
    const zoomedOut = await canvasImage();
    assert.notEqual(zoomedIn, before, `${name} preview zooms in`);
    assert.notEqual(zoomedOut, zoomedIn, `${name} preview zooms out`);
    console.log(`PASS ${name} preview zoom moves in and out`);
  }
  // Zoom-in is bounded by the rig's bounding sphere: after a maximum zoom-in
  // the camera stays outside the model (a flat model never fills the canvas).
  const maxZoomCoverage = async (zipPath) => {
    await replacePreview(zipPath);
    const zoomPoint = await evaluate(
      `(async () => { const canvas = await ${currentCanvasAfterFrames}('canvas[aria-label="Interactive model preview"]', true); const r = canvas.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...zoomPoint });
    for (let i = 0; i < 40; i++) {
      await cdp('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        ...zoomPoint,
        deltaX: 0,
        deltaY: -120,
      });
    }
    await delay(500);
    return evaluate(`(async () => {
      const preview = await ${currentCanvasAfterFrames}('canvas[aria-label="Interactive model preview"]', true);
      const image = new Image();
      image.src = preview.toDataURL();
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let opaque = 0;
      for (let p = 3; p < data.length; p += 4) if (data[p] > 0) opaque++;
      return opaque / (canvas.width * canvas.height);
    })()`);
  };
  const triangleCoverage = await maxZoomCoverage(valid);
  const cubeCoverage = await maxZoomCoverage(cubeZips.unit);
  console.log(
    `maximum zoom-in coverage: triangle ${triangleCoverage.toFixed(3)}, unit cube ${cubeCoverage.toFixed(3)}`,
  );
  assert.ok(
    triangleCoverage > 0.05 && triangleCoverage < 0.75,
    `maximum zoom-in must keep the camera outside a flat model: coverage ${triangleCoverage}`,
  );
  console.log('PASS maximum zoom-in keeps the camera outside the model bounds');
  for (const size of ['0.5', '1', '2']) {
    await setModelInput('Default Size', size);
    for (const position of ['0', '0.2']) {
      await setModelInput('Position X', position);
      const coverage = await maxZoomCoverage(valid);
      console.log(
        `maximum zoom-in size ${size}, offset ${position}: ${coverage}`,
      );
      assert.ok(
        coverage > 0.05 && coverage < 0.75,
        `maximum zoom must retain the flat model outside the camera at size ${size}, offset ${position}: ${coverage}`,
      );
    }
  }
  await resetModelInput('Default Size');
  await resetModelInput('Position X');
  await upload(valid);
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'ready after model rig checks',
  );
  // --- Scene background color + transparent PNG option (T5 / slice H) ---
  // Measured through the public UI: preview canvas pixels, the downloaded PNG
  // and every decoded GIF frame. The gate overlay is DOM, never in the canvas.
  const PREVIEW = 'canvas[aria-label="Interactive model preview"]';
  await evaluate(
    `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = true)`,
  );
  await evaluate(`window.mtiBg = (() => {
    const load = async src => { const i = new Image(); i.src = src; await i.decode(); return i; };
    const draw = source => { const w = source.naturalWidth ?? source.displayWidth ?? source.width, h = source.naturalHeight ?? source.displayHeight ?? source.height; const c = document.createElement('canvas'); c.width = w; c.height = h; const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(source, 0, 0); return { ctx, w, h }; };
    const corners = source => { const { ctx, w, h } = draw(source); return [[1, 1], [w - 2, 1], [1, h - 2], [w - 2, h - 2]].map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]); };
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return {
      previewUrl: async () => { await frame(); return document.querySelector('${PREVIEW}').toDataURL(); },
      preview: async () => corners(await load(await window.mtiBg.previewUrl())),
      png: async () => corners(await load(document.querySelector('a[download$=".png"]').href)),
      gif: async () => {
        const bytes = await (await fetch(document.querySelector('a[download$=".gif"]').href)).arrayBuffer();
        const decoder = new ImageDecoder({ data: bytes, type: 'image/gif' });
        await decoder.tracks.ready;
        const out = [];
        for (let i = 0; i < decoder.tracks.selectedTrack.frameCount; i++) {
          const { image } = await decoder.decode({ frameIndex: i });
          out.push(corners(image));
          image.close();
        }
        return out;
      },
      // Share of the model's opaque pixels in "before" that are unchanged in "after".
      sameModel: async (beforeUrl, afterUrl, bg) => {
        const a = draw(await load(beforeUrl)), b = draw(await load(afterUrl));
        const da = a.ctx.getImageData(0, 0, a.w, a.h).data, db = b.ctx.getImageData(0, 0, b.w, b.h).data;
        let model = 0, same = 0;
        for (let p = 0; p < da.length; p += 4) {
          if (da[p + 3] !== 255 || Math.max(Math.abs(da[p] - bg[0]), Math.abs(da[p + 1] - bg[1]), Math.abs(da[p + 2] - bg[2])) < 60) continue;
          model++;
          if (db[p + 3] === 255 && Math.abs(da[p] - db[p]) <= 6 && Math.abs(da[p + 1] - db[p + 1]) <= 6 && Math.abs(da[p + 2] - db[p + 2]) <= 6) same++;
        }
        return { model, same };
      },
    };
  })()`);
  const checkerboard = () =>
    evaluate(
      `getComputedStyle(document.querySelector('${PREVIEW}')).backgroundImage.includes('linear-gradient')`,
    );
  const near = (pixel, rgb, alpha, label) => {
    for (let c = 0; c < 3; c++)
      assert.ok(
        Math.abs(pixel[c] - rgb[c]) <= 1,
        `${label}: channel ${c} is ${pixel[c]}, expected ${rgb[c]} (${pixel})`,
      );
    assert.equal(pixel[3], alpha, `${label}: alpha ${pixel}`);
  };
  const waitPreviewCorner = async (rgb, alpha, label) => {
    let corners;
    for (let i = 0; i < 50; i++) {
      corners = await evaluate('window.mtiBg.preview()');
      if (
        corners.every(
          (p) =>
            p[3] === alpha &&
            p
              .slice(0, 3)
              .every((v, c) => alpha === 0 || Math.abs(v - rgb[c]) <= 1),
        )
      )
        return corners;
      await delay(100);
    }
    throw new Error(`${label}: preview corners ${JSON.stringify(corners)}`);
  };
  const readyTag =
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')";
  const generateOutputs = async (label) => {
    await upload(valid);
    await wait(readyTag, `${label} preview ready`);
    await evaluate("document.querySelector('.mti-button--primary').click()");
    await wait(
      `!!document.querySelector('a[download$=".png"]')`,
      `${label} generation`,
      120000,
    );
    return {
      png: await evaluate('window.mtiBg.png()'),
      gif: await evaluate('window.mtiBg.gif()'),
    };
  };
  const assertOutputs = ({ png, gif }, rgb, pngAlpha, label) => {
    png.forEach((p, i) => near(p, rgb, pngAlpha, `${label} PNG corner ${i}`));
    assert.ok(gif.length >= 2, `${label}: GIF decoded ${gif.length} frames`);
    gif.forEach((frame, f) =>
      frame.forEach((p, i) =>
        near(p, rgb, 255, `${label} GIF frame ${f} corner ${i}`),
      ),
    );
    console.log(
      `measured ${label}: PNG corner ${JSON.stringify(png[0])}, GIF ${gif.length} frames, frame0 corner ${JSON.stringify(gif[0][0])}, worst GIF channel error ${Math.max(...gif.flatMap((f) => f.flatMap((p) => [0, 1, 2].map((c) => Math.abs(p[c] - rgb[c])))))}`,
    );
  };

  // Default: the configured #112233 is a real opaque color.
  await evaluate(
    `document.querySelector('.mti-settings button[aria-label="Reset Transparent PNG background"]').click()`,
  );
  await closeNotification();
  await evaluate(
    `document.querySelector('.mti-settings button[aria-label="Reset Background"]').click()`,
  );
  await closeNotification();
  assert.equal(
    await evaluate(
      `document.querySelector('.mti-settings input[type=color]').value`,
    ),
    '#112233',
  );
  assert.equal(
    await evaluate(`${transparentBox}.checked`),
    false,
    'transparent is off by default',
  );
  assert.equal(
    await evaluate(
      `${transparentBox}.getAttribute('aria-describedby') && document.getElementById(${transparentBox}.getAttribute('aria-describedby')).textContent`,
    ),
    'GIF is always opaque',
  );
  const defaultCorners = await waitPreviewCorner(
    [0x11, 0x22, 0x33],
    255,
    'default preview',
  );
  console.log(
    'measured default preview corners',
    JSON.stringify(defaultCorners),
  );
  assert.equal(await checkerboard(), false, 'no checkerboard while opaque');
  const defaultOutputs = await generateOutputs('default');
  assertOutputs(defaultOutputs, [0x11, 0x22, 0x33], 255, 'default #112233');
  console.log(
    'PASS default background is the opaque #112233 in preview, PNG and every GIF frame',
  );

  // Changing the color updates the live preview without recreating anything.
  const previewIdentity = `(() => { const canvases = document.querySelectorAll('${PREVIEW}'); const canvas = canvases[0]; const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl'); return { count: canvases.length, same: canvas === window.__cv, ctx: gl === window.__gl, lost: gl.isContextLost(), blobFetches: window.__blobFetches }; })()`;
  await upload(valid);
  await wait(readyTag, 'preview ready before identity tagging');
  await evaluate(`(() => {
    const canvas = document.querySelector('${PREVIEW}');
    window.__cv = canvas;
    window.__gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    window.__blobFetches = 0;
    window.__fetchReal = window.fetch.bind(window);
    window.fetch = (...args) => { if ((args[0] instanceof Request ? args[0].url : String(args[0])).startsWith('blob:')) window.__blobFetches++; return window.__fetchReal(...args); };
  })()`);
  await evaluate(`window.__before = window.mtiBg.previewUrl()`);
  const beforeUrl = await evaluate('window.__before');
  await colorEvents('#336699');
  await waitPreviewCorner([0x33, 0x66, 0x99], 255, 'changed color preview');
  assert.deepEqual(
    await evaluate(previewIdentity),
    { count: 1, same: true, ctx: true, lost: false, blobFetches: 0 },
    'color change keeps canvas, context and loaded model',
  );
  const afterUrl = await evaluate('window.mtiBg.previewUrl()');
  const moved = await evaluate(
    `window.mtiBg.sameModel(${JSON.stringify(beforeUrl)}, ${JSON.stringify(afterUrl)}, [0x11, 0x22, 0x33])`,
  );
  console.log(
    'camera/model unchanged after color change',
    JSON.stringify(moved),
  );
  assert.ok(
    moved.model > 500 && moved.same / moved.model > 0.97,
    `color change must not move the camera ${JSON.stringify(moved)}`,
  );
  assertOutputs(
    await generateOutputs('changed'),
    [0x33, 0x66, 0x99],
    255,
    'changed #336699',
  );
  console.log('PASS changing Background updates preview, PNG and GIF');

  // Transparent PNG: preview checkerboard + alpha 0, PNG alpha 0, GIF opaque.
  await upload(valid);
  await wait(readyTag, 'preview ready before transparent');
  await evaluate(`(() => {
    const canvas = document.querySelector('${PREVIEW}');
    window.__cv = canvas;
    window.__gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    window.__blobFetches = 0;
  })()`);
  const opaqueUrl = await evaluate('window.mtiBg.previewUrl()');
  await evaluate(`${transparentBox}.focus()`);
  await cdp('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: ' ',
    code: 'Space',
    text: ' ',
  });
  await cdp('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: ' ',
    code: 'Space',
  });
  assert.equal(
    await evaluate(`${transparentBox}.checked`),
    true,
    'Space toggles the checkbox',
  );
  await waitPreviewCorner([0, 0, 0], 0, 'transparent preview');
  assert.equal(
    await checkerboard(),
    true,
    'checkerboard shows while transparent',
  );
  assert.deepEqual(
    await evaluate(previewIdentity),
    { count: 1, same: true, ctx: true, lost: false, blobFetches: 0 },
    'checkbox toggle keeps canvas, context and loaded model',
  );
  const transparentUrl = await evaluate('window.mtiBg.previewUrl()');
  const unmoved = await evaluate(
    `window.mtiBg.sameModel(${JSON.stringify(opaqueUrl)}, ${JSON.stringify(transparentUrl)}, [0x33, 0x66, 0x99])`,
  );
  console.log('camera/model unchanged after toggle', JSON.stringify(unmoved));
  assert.ok(
    unmoved.model > 500 && unmoved.same / unmoved.model > 0.97,
    `toggle must not move the camera ${JSON.stringify(unmoved)}`,
  );
  // The checkerboard follows the theme.
  const checkerColors = async (scheme) => {
    await cdp('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: scheme }],
    });
    await delay(100);
    return evaluate(
      `(() => { const s = getComputedStyle(document.querySelector('${PREVIEW}')); return s.backgroundColor + '|' + s.backgroundImage; })()`,
    );
  };
  const lightChecker = await checkerColors('light');
  const darkChecker = await checkerColors('dark');
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  assert.notEqual(lightChecker, darkChecker, 'checkerboard is theme-aware');
  // Held load: changes made while the model loads apply once ready.
  await evaluate(`(() => {
    window.__held = [];
    window.__fetchHold = window.fetch;
    window.fetch = async (...args) => {
      const response = await window.__fetchReal(...args);
      if ((args[0] instanceof Request ? args[0].url : String(args[0])).startsWith('blob:')) await new Promise(resolve => window.__held.push(resolve));
      return response;
    };
  })()`);
  await upload(cubeZips.unit);
  await wait(
    'window.__held.length === 1',
    'preview load held for background edits',
  );
  await colorEvents('#884422');
  await evaluate(`${transparentBox}.click()`);
  await evaluate(`window.fetch = window.__fetchReal; window.__held.shift()()`);
  await wait(readyTag, 'held preview ready');
  await waitPreviewCorner([0x88, 0x44, 0x22], 255, 'held change preview');
  assert.equal(
    await checkerboard(),
    false,
    'held toggle applied: checkerboard off',
  );
  console.log(
    'PASS color and checkbox changes during a held load apply when ready',
  );
  await colorEvents('#336699');
  await evaluate(`${transparentBox}.click()`);
  assert.equal(await evaluate(`${transparentBox}.checked`), true);
  const transparentOutputs = await (async () => {
    await evaluate("document.querySelector('.mti-button--primary').click()");
    await wait(
      `${transparentBox}.matches(":disabled")`,
      'checkbox disabled while generating',
    );
    await wait(
      `!!document.querySelector('a[download$=".png"]')`,
      'transparent generation',
      120000,
    );
    return {
      png: await evaluate('window.mtiBg.png()'),
      gif: await evaluate('window.mtiBg.gif()'),
    };
  })();
  transparentOutputs.png.forEach((p, i) =>
    assert.equal(p[3], 0, `transparent PNG corner ${i} alpha ${p}`),
  );
  transparentOutputs.gif.forEach((frame, f) =>
    frame.forEach((p, i) =>
      near(
        p,
        [0x33, 0x66, 0x99],
        255,
        `transparent GIF frame ${f} corner ${i}`,
      ),
    ),
  );
  console.log(
    'measured transparent PNG corner',
    JSON.stringify(transparentOutputs.png[0]),
    'GIF frame0 corner',
    JSON.stringify(transparentOutputs.gif[0][0]),
  );
  console.log(
    'PASS transparent checkbox keeps PNG transparent and the GIF opaque',
  );

  // Reset restores the default; the stage is opaque again.
  await evaluate(
    `document.querySelector('.mti-settings button[aria-label="Reset Transparent PNG background"]').click()`,
  );
  await closeNotification();
  assert.equal(
    await evaluate(`${transparentBox}.checked`),
    false,
    'reset unchecks transparent',
  );
  await evaluate(
    `document.querySelector('.mti-settings button[aria-label="Reset Background"]').click()`,
  );
  await closeNotification();
  assert.equal(
    await evaluate(
      `document.querySelector('.mti-settings input[type=color]').value`,
    ),
    '#112233',
  );
  console.log('PASS resets restore #112233 and opaque PNG');

  // Persistence round trip; loading must not rewrite storage.
  await colorEvents('#336699');
  await evaluate(`${transparentBox}.click()`);
  const stored = await evaluate(`localStorage.getItem('appConfig')`);
  assert.equal(JSON.parse(stored).output.transparentBackground, true);
  assert.equal(JSON.parse(stored).scene.background, 0x336699);
  await cdp('Page.reload');
  await wait("!!document.querySelector('#model-zip')", 'SPA reload');
  await wait(`!!${transparentBox}`, 'settings after reload');
  await evaluate(
    `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = true)`,
  );
  assert.equal(
    await evaluate(`localStorage.getItem('appConfig')`),
    stored,
    'loading does not rewrite storage',
  );
  assert.equal(
    await evaluate(`${transparentBox}.checked`),
    true,
    'transparent survives reload',
  );
  assert.equal(
    await evaluate(
      `document.querySelector('.mti-settings input[type=color]').value`,
    ),
    '#336699',
  );
  await evaluate(
    `document.querySelector('.mti-settings button[aria-label="Reset Transparent PNG background"]').click()`,
  );
  await closeNotification();
  await evaluate(
    `document.querySelector('.mti-settings button[aria-label="Reset Background"]').click()`,
  );
  await closeNotification();
  assert.equal(
    JSON.parse(await evaluate(`localStorage.getItem('appConfig')`)).output
      .transparentBackground,
    false,
  );
  console.log(
    'PASS background and transparency persist across reload without rewriting storage',
  );
  // ---- Live turntable preview (slice F) --------------------------------
  // An asymmetric three-arm corner solid (arms 4, 3 and 2 long along x, y, z)
  // so every quarter turn about every axis looks different.
  const armsZip = join(temp, 'arms.zip');
  {
    const boxes = [
      [0, 4, 0, 1, 0, 1],
      [0, 1, 0, 3, 0, 1],
      [0, 1, 0, 1, 0, 2],
    ];
    const lines = [];
    boxes.forEach(([x0, x1, y0, y1, z0, z1], b) => {
      for (const x of [x0, x1])
        for (const y of [y0, y1])
          for (const z of [z0, z1]) lines.push(`v ${x} ${y} ${z}`);
      const o = b * 8;
      for (const f of [
        '1 2 4 3',
        '5 7 8 6',
        '1 5 6 2',
        '3 4 8 7',
        '1 3 7 5',
        '2 6 8 4',
      ])
        lines.push(
          'f ' +
            f
              .split(' ')
              .map((i) => Number(i) + o)
              .join(' '),
        );
    });
    const arms = new JSZip();
    arms.file('arms.obj', lines.join('\n') + '\n');
    await writeFile(armsZip, await arms.generateAsync({ type: 'nodebuffer' }));
  }
  await evaluate(
    `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = true)`,
  );
  const labelled = (type, text) =>
    `[...document.querySelectorAll('.mti-settings input[type=${type}]')].find(i => [...i.labels].some(l => l.textContent.trim() === ${JSON.stringify(text)}))`;
  const setNum = async (label, text) => {
    await evaluate(
      `(() => { const input = ${labelled('number', label)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)}); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); })()`,
    );
    await wait(
      `${labelled('number', label)}.value === ${JSON.stringify(text)}`,
      `${label} = ${text}`,
    );
  };
  const autoBox = labelled('checkbox', 'Auto rotate preview');
  const setAuto = async (on) => {
    if ((await evaluate(`${autoBox}.checked`)) !== on)
      await evaluate(`${autoBox}.click()`);
    assert.equal(await evaluate(`${autoBox}.checked`), on);
  };
  const setAxis = async (axis) => {
    await evaluate(
      `document.querySelector('.mti-settings [aria-haspopup=listbox]').click()`,
    );
    await wait(`!!document.querySelector('[role=option]')`, 'axis options');
    await evaluate(
      `[...document.querySelectorAll('[role=option]')].find(o => o.textContent.trim().toLowerCase() === ${JSON.stringify(axis)}).click()`,
    );
    await wait(
      `document.querySelector('.mti-settings [aria-haspopup=listbox]').textContent.trim() === ${JSON.stringify(axis)}`,
      `axis ${axis}`,
    );
  };
  await evaluate(`window.tt = (() => {
    const small = document.createElement('canvas'); small.width = small.height = 128;
    const ctx = small.getContext('2d', { willReadFrequently: true });
    const hash = () => {
      ctx.clearRect(0, 0, 128, 128);
      ctx.drawImage(document.querySelector('${PREVIEW}'), 0, 0, 128, 128);
      const d = ctx.getImageData(0, 0, 128, 128).data;
      let h = 2166136261;
      for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619) >>> 0;
      return h;
    };
    const frame = () => new Promise(r => requestAnimationFrame(r));
    return {
      hash,
      settled: async () => { await frame(); await frame(); return hash(); },
      // [t, hash] samples, one per animation frame, for ms milliseconds.
      sample: async ms => { const out = [], t0 = performance.now(); while (performance.now() - t0 < ms) { await frame(); out.push([performance.now() - t0, hash()]); } return out; },
    };
  })()`);
  const sample = (ms) => evaluate(`window.tt.sample(${ms})`);
  const distinct = (samples) => [...new Set(samples.map(([, h]) => h))];
  const firstSeen = distinct;
  const settledHash = () => evaluate('window.tt.settled()');
  // Forward steps through a learned cycle, to turn samples into an angle.
  const advance = (samples, cycle) => {
    let steps = 0,
      previous = cycle.indexOf(samples[0][1]);
    for (const [, h] of samples) {
      const k = cycle.indexOf(h);
      assert.ok(k >= 0, `sample is one of the ${cycle.length} cycle states`);
      steps += (k - previous + cycle.length) % cycle.length;
      previous = k;
    }
    return steps;
  };

  await upload(armsZip);
  await wait(readyTag, 'arms preview ready');
  await evaluate(`(() => {
    const canvas = document.querySelector('${PREVIEW}');
    window.__ttCanvas = canvas;
    window.__ttGl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    window.__ttFetches = 0;
    const real = window.fetch.bind(window);
    window.fetch = (...args) => { if ((args[0] instanceof Request ? args[0].url : String(args[0])).startsWith('blob:')) window.__ttFetches++; return real(...args); };
  })()`);
  const identity = `(() => { const c = document.querySelectorAll('${PREVIEW}'); const gl = c[0].getContext('webgl2') ?? c[0].getContext('webgl'); return { count: c.length, canvas: c[0] === window.__ttCanvas, ctx: gl === window.__ttGl, lost: gl.isContextLost(), blobFetches: window.__ttFetches }; })()`;
  const same = {
    count: 1,
    canvas: true,
    ctx: true,
    lost: false,
    blobFetches: 0,
  };

  // Default is off, helper explains the scope, and the preview is static.
  assert.equal(
    await evaluate(`${autoBox}.checked`),
    false,
    'Auto rotate preview is off by default',
  );
  assert.equal(
    await evaluate(
      `document.getElementById(${autoBox}.getAttribute('aria-describedby')).textContent`,
    ),
    'Preview only. The GIF always rotates.',
  );
  assert.equal(
    await evaluate(
      `[...document.querySelectorAll('.mti-settings label')].some(l => l.textContent.trim() === 'Auto Rotate')`,
    ),
    false,
    'old label is gone',
  );
  // Earlier checks leave the persisted axis changed; start from y.
  await setAxis('y');
  await setNum('Total Frames', '4');
  await setNum('FPS', '1');
  const staticHash = await settledHash();
  const idle = await sample(1200);
  assert.deepEqual(
    distinct(idle),
    [staticHash],
    'preview is static while Auto rotate preview is off',
  );
  console.log(`PASS default off and static (angle-0 signature ${staticHash})`);

  // Learn the four quarter-turn states about y, then measure progression.
  await setAuto(true);
  const learn = await sample(4600);
  const cycle = firstSeen(learn);
  console.log(
    `y axis, 4 frames @ 1 fps: ${cycle.length} distinct states over 4.6 s; first state == static angle 0: ${cycle[0] === staticHash}`,
  );
  assert.equal(
    cycle.length,
    4,
    'exactly four states: camera never moves, only the rig turns',
  );
  assert.equal(
    cycle[0],
    staticHash,
    'frame 0 of the live turntable equals the static angle-0 pixels',
  );
  const speeds = {};
  for (const fps of [2, 8]) {
    await setNum('FPS', String(fps));
    await delay(300);
    const run = await sample(3000);
    const steps = advance(run, cycle);
    speeds[fps] = (steps * 90) / (run.at(-1)[0] / 1000);
    console.log(
      `fps ${fps}: ${steps} quarter turns (${steps * 90} deg) in ${(run.at(-1)[0] / 1000).toFixed(2)} s = ${speeds[fps].toFixed(0)} deg/s (expected ${fps * 90})`,
    );
    assert.ok(
      Math.abs(speeds[fps] / (fps * 90) - 1) < 0.25,
      `fps ${fps} progression matches frames per second`,
    );
  }
  assert.ok(speeds[8] > speeds[2] * 3, 'a higher FPS advances faster');
  assert.deepEqual(
    await evaluate(identity),
    same,
    'FPS/Total Frames edits keep canvas, context and model',
  );

  // Axis: each axis has a different motion; changing it keeps the same canvas.
  await setNum('FPS', '4');
  const axisStates = {};
  for (const axis of ['y', 'x', 'z']) {
    await setAxis(axis);
    await delay(300);
    axisStates[axis] = distinct(await sample(2200));
    console.log(
      `axis ${axis}: ${axisStates[axis].length} states, contains angle 0: ${axisStates[axis].includes(staticHash)}`,
    );
    assert.equal(
      axisStates[axis].length,
      4,
      `axis ${axis} turns through 4 states`,
    );
    assert.ok(
      axisStates[axis].includes(staticHash),
      `axis ${axis} passes through the static angle-0 pixels`,
    );
    assert.deepEqual(
      await evaluate(identity),
      same,
      `axis ${axis} keeps canvas, context and model`,
    );
  }
  for (const [a, b] of [
    ['x', 'y'],
    ['y', 'z'],
    ['x', 'z'],
  ]) {
    const shared = axisStates[a].filter((h) => axisStates[b].includes(h));
    console.log(`axes ${a}/${b} share ${shared.length} state(s)`);
    assert.deepEqual(
      shared,
      [staticHash],
      `axes ${a} and ${b} differ except at angle 0`,
    );
  }
  await setAxis('y');

  // Interaction pauses the rotation; ~1.5 s idle resumes it.
  await evaluate(`document.querySelector('${PREVIEW}').focus()`);
  await delay(400);
  await delay(400);
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', text: 'a' });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a' });
  const afterKey = await sample(4000);
  const keyFrozen = afterKey.filter(([t]) => t < 1200);
  assert.equal(
    distinct(keyFrozen).length,
    1,
    'rotation is paused for 1.2 s after a key',
  );
  const keyResume = afterKey.find(([, h]) => h !== afterKey[0][1]);
  console.log(
    `key: frozen 1.2 s, resumed after ${keyResume ? keyResume[0].toFixed(0) : 'never'} ms`,
  );
  assert.ok(
    keyResume && keyResume[0] > 1200 && keyResume[0] < 3200,
    'rotation resumes after the idle window',
  );
  const point2 = await evaluate(
    `(() => { const r = document.querySelector('${PREVIEW}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
  );
  await cdp('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...point2,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  await delay(100);
  const held = await sample(2400);
  assert.equal(
    distinct(held).length,
    1,
    'rotation stays paused while the pointer is held (longer than the idle window)',
  );
  await cdp('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...point2,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
  const afterRelease = await sample(4000);
  assert.equal(
    distinct(afterRelease.filter(([t]) => t < 1200)).length,
    1,
    'still paused 1.2 s after release',
  );
  const releaseResume = afterRelease.find(([, h]) => h !== afterRelease[0][1]);
  console.log(
    `pointer: held 2.4 s frozen, resumed ${releaseResume ? releaseResume[0].toFixed(0) : 'never'} ms after release`,
  );
  assert.ok(
    releaseResume && releaseResume[0] > 1200 && releaseResume[0] < 3200,
    'rotation resumes after release plus idle',
  );
  assert.equal(
    distinct(await sample(2000)).length > 1,
    true,
    'still spinning later',
  );
  for (const [name, run] of [
    ['key', afterKey],
    ['held', held],
    ['release', afterRelease],
  ])
    console.log(
      `${name}: ${run.length} samples, ${run.filter(([, h]) => !cycle.includes(h)).length} outside the cycle`,
    );
  assert.equal(
    distinct([...afterKey, ...held, ...afterRelease]).every((h) =>
      cycle.includes(h),
    ),
    true,
    'interaction without movement never moved the camera',
  );
  console.log(
    'PASS interaction pauses and idle resumes the turntable; camera untouched',
  );

  // prefers-reduced-motion: static, with the reason in the helper text.
  await cdp('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  await wait(
    `document.getElementById(${autoBox}.getAttribute('aria-describedby')).textContent.includes('reduced motion')`,
    'reduced-motion helper text',
  );
  await delay(300);
  assert.equal(await settledHash(), staticHash, 'reduced motion shows angle 0');
  assert.deepEqual(
    distinct(await sample(2000)),
    [staticHash],
    'preview stays static under prefers-reduced-motion',
  );
  assert.equal(
    await evaluate(`${autoBox}.checked`),
    true,
    'the setting itself is kept',
  );
  console.log(
    'PASS prefers-reduced-motion keeps the preview static and explains it',
  );
  await cdp('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  await wait(
    `!document.getElementById(${autoBox}.getAttribute('aria-describedby')).textContent.includes('reduced motion')`,
    'helper text restored',
  );
  assert.equal(
    distinct(await sample(2200)).length,
    4,
    'spins again once reduced motion is cleared',
  );

  // Off returns to the exact static angle 0, on the same canvas/context.
  await delay(700);
  await setAuto(false);
  await delay(300);
  assert.equal(
    await settledHash(),
    staticHash,
    'turning it off restores the exact angle-0 pixels',
  );
  assert.deepEqual(
    distinct(await sample(1500)),
    [staticHash],
    'static after turning off',
  );
  assert.deepEqual(
    await evaluate(identity),
    same,
    'toggling keeps canvas, context and model',
  );
  console.log(
    'PASS off restores exact angle-0 pixels; toggles keep canvas, context and model',
  );

  // Generate must not depend on the spinning preview.
  await setNum('Total Frames', '8');
  await evaluate(`window.ttOutputs = (() => {
    const load = async src => { const i = new Image(); i.src = src; await i.decode(); return i; };
    const pixels = img => { const w = img.naturalWidth ?? img.displayWidth, h = img.naturalHeight ?? img.displayHeight; const c = document.createElement('canvas'); c.width = w; c.height = h; const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0); return ctx.getImageData(0, 0, w, h).data; };
    const hash = d => { let h = 2166136261; for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619) >>> 0; return h; };
    return async () => {
      const png = pixels(await load(document.querySelector('a[download$=".png"]').href));
      const decoder = new ImageDecoder({ data: await (await fetch(document.querySelector('a[download$=".gif"]').href)).arrayBuffer(), type: 'image/gif' });
      await decoder.tracks.ready;
      const gif = [];
      for (let i = 0; i < decoder.tracks.selectedTrack.frameCount; i++) { const { image } = await decoder.decode({ frameIndex: i }); gif.push(pixels(image)); image.close(); }
      let diff = 0; for (let i = 0; i < png.length; i++) diff += Math.abs(png[i] - gif[0][i]);
      return { png: hash(png), gif: gif.map(hash), pngVsGif0: diff / png.length };
    };
  })()`);
  const generateWith = async (autoRotate) => {
    await upload(armsZip);
    await wait(readyTag, `arms preview ready (auto rotate ${autoRotate})`);
    await setAuto(autoRotate);
    if (autoRotate) {
      await delay(400);
      assert.ok(
        distinct(await sample(1500)).length > 1,
        'preview is spinning when Generate is pressed',
      );
    }
    await evaluate("document.querySelector('.mti-button--primary').click()");
    await wait(
      `!!document.querySelector('a[download$=".png"]')`,
      `generation (auto rotate ${autoRotate})`,
      120000,
    );
    return evaluate('window.ttOutputs()');
  };
  const spun = await generateWith(true);
  const still = await generateWith(false);
  console.log(
    `outputs spinning: png ${spun.png}, gif ${spun.gif.length} frames, PNG-vs-GIF0 mean diff ${spun.pngVsGif0.toFixed(2)}`,
  );
  console.log(
    `outputs static:   png ${still.png}, gif ${still.gif.length} frames, PNG-vs-GIF0 mean diff ${still.pngVsGif0.toFixed(2)}`,
  );
  assert.equal(spun.gif.length, 8);
  assert.equal(
    spun.png,
    still.png,
    'PNG is identical with the preview spinning',
  );
  assert.deepEqual(
    spun.gif,
    still.gif,
    'every GIF frame (including frame 0 and frame 4) is identical',
  );
  assert.ok(
    spun.pngVsGif0 < 25 && still.pngVsGif0 < 25,
    'PNG equals GIF frame 0',
  );
  assert.notEqual(spun.gif[0], spun.gif[4], 'the GIF itself rotates');
  console.log(
    'PASS Generate while spinning gives the same PNG and GIF frames as with it off',
  );
  // ---- Viewer controls: pan, reset, damping, shortcuts (slice G) --------
  // Fixed behavior (no settings): right-drag / Shift+drag pan, wheel zoom to
  // the cursor, damping, Reset view (button, F, 0, double-click), Shift+Arrows.
  const flatZip = join(temp, 'flat.zip');
  {
    // Three rectangles in the z = 0 plane (an asymmetric flat "F"): a plane
    // facing the camera makes zoom about a point an exact image homothety.
    const lines = [];
    [
      [0, 0, 4, 1],
      [0, 1, 1, 3],
      [3, 1, 4, 2],
    ].forEach(([x0, y0, x1, y1], r) => {
      for (const [x, y] of [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ])
        lines.push(`v ${x} ${y} 0`);
      lines.push(`f ${r * 4 + 1} ${r * 4 + 2} ${r * 4 + 3} ${r * 4 + 4}`);
    });
    const flat = new JSZip();
    flat.file('flat.obj', lines.join('\n') + '\n');
    await writeFile(flatZip, await flat.generateAsync({ type: 'nodebuffer' }));
  }
  const modKeys = { shift: 8, ctrl: 2, alt: 1, meta: 4 };
  const keyEvent = async (key, mods = 0, extra = {}) => {
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      modifiers: mods,
      ...extra,
    });
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      modifiers: mods,
      ...extra,
    });
  };
  const mouse = (type, x, y, o = {}) =>
    cdp('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'none',
      buttons: 0,
      clickCount: 0,
      modifiers: 0,
      ...o,
    });
  const drag = async ({
    button = 'left',
    buttons = 1,
    modifiers = 0,
    from,
    to,
    steps = 8,
    release = true,
  }) => {
    await mouse('mouseMoved', from.x, from.y);
    await mouse('mousePressed', from.x, from.y, {
      button,
      buttons,
      clickCount: 1,
      modifiers,
    });
    for (let i = 1; i <= steps; i++)
      await mouse(
        'mouseMoved',
        from.x + ((to.x - from.x) * i) / steps,
        from.y + ((to.y - from.y) * i) / steps,
        { button, buttons, modifiers },
      );
    if (release)
      await mouse('mouseReleased', to.x, to.y, {
        button,
        buttons: 0,
        clickCount: 1,
        modifiers,
      });
  };
  const canvasRect = () =>
    evaluate(
      `(() => { const r = document.querySelector('${PREVIEW}').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`,
    );
  const at = (rect, fx, fy) => ({
    x: rect.x + rect.w * fx,
    y: rect.y + rect.h * fy,
  });
  await evaluate(`window.vc = {
    handle: () => {
      const canvas = document.querySelector('${PREVIEW}');
      let fiber = canvas[Object.keys(canvas).find(k => k.startsWith('__reactFiber$'))];
      while (fiber) {
        const handle = fiber.memoizedProps?.ref?.current;
        if (handle?.snapshotView) return handle;
        fiber = fiber.return;
      }
      return null;
    },
    events: [],
  };
  for (const type of ['contextmenu', 'keydown'])
    window.addEventListener(type, event => window.vc.events.push({ type, key: event.key, target: event.target === document.querySelector('${PREVIEW}') ? 'canvas' : event.target.tagName, prevented: event.defaultPrevented }));`);
  const snap = async () =>
    JSON.parse(
      await evaluate('JSON.stringify(window.vc.handle().snapshotView())'),
    );
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
  const len = (v) => Math.hypot(v.x, v.y, v.z);
  const offsetOf = (s) => sub(s.position, s.target);
  const sameVec = (a, b, eps, label) =>
    assert.ok(len(sub(a, b)) <= eps, `${label}: ${JSON.stringify([a, b])}`);
  const settle = async (ms = 1500) => {
    await delay(ms);
    await canvasImage();
  };
  const overridePrefersReduced = (value) =>
    cdp('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value }],
    });
  const focusCanvas = () =>
    evaluate(`document.querySelector('${PREVIEW}').focus()`);

  await setAuto(false);
  await setNum('Default Size', '1');
  await upload(armsZip);
  await wait(readyTag, 'viewer controls: arms preview ready');
  await evaluate(`(() => {
    const canvas = document.querySelector('${PREVIEW}');
    window.__vcCanvas = canvas;
    window.__vcGl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  })()`);
  const vcIdentity = `(() => { const c = document.querySelectorAll('${PREVIEW}'); const gl = c[0].getContext('webgl2') ?? c[0].getContext('webgl'); return c.length === 1 && c[0] === window.__vcCanvas && gl === window.__vcGl && !gl.isContextLost(); })()`;
  await focusCanvas();
  const freshImage = await canvasImage();
  const freshView = await snap();
  const rect = await canvasRect();
  const centre = at(rect, 0.5, 0.5);
  const d0 = len(offsetOf(freshView));
  sameVec(freshView.target, { x: 0, y: 0, z: 0 }, 0, 'fresh target');
  console.log(
    `fresh view: distance ${d0.toFixed(4)}, canvas ${rect.w}x${rect.h}`,
  );

  // Discoverability and structure.
  assert.equal(
    await evaluate(
      `document.getElementById(document.querySelector('${PREVIEW}').getAttribute('aria-describedby'))?.textContent`,
    ),
    'Drag: orbit · Right-drag or Shift+drag: pan · Wheel: zoom · Arrows: orbit · Shift+Arrows: pan · +/−: zoom · F or 0: reset view · Double-click: reset',
    'canvas is described by the documented shortcuts',
  );
  await check(
    'viewer buttons: Reset view next to the zoom buttons, canvas touch-action none',
    `(() => { const buttons = [...document.querySelectorAll('.mti-controls button')]; const names = buttons.map(b => b.getAttribute('aria-label') ?? b.textContent.trim()); return names.join('|') === 'Reset view|Zoom out|Zoom in' && buttons[0].tagName === 'BUTTON' && getComputedStyle(document.querySelector('${PREVIEW}')).touchAction === 'none'; })()`,
  );

  // Right-drag pans: pixels and snapshot target change, orbit offset does not.
  await drag({
    button: 'right',
    buttons: 2,
    from: at(rect, 0.5, 0.5),
    to: at(rect, 0.62, 0.56),
  });
  await settle();
  const rightPan = await snap();
  console.log(`right-drag target ${JSON.stringify(rightPan.target)}`);
  assert.notEqual(await canvasImage(), freshImage, 'right-drag changes pixels');
  assert.ok(len(rightPan.target) > 0.05, 'right-drag moves the target');
  assert.ok(
    rightPan.target.x < 0 && rightPan.target.y > 0,
    'dragging right/down moves the camera left/up (content follows the cursor)',
  );
  sameVec(
    offsetOf(rightPan),
    offsetOf(freshView),
    1e-6,
    'pan keeps the orbit offset',
  );
  assert.equal(
    await evaluate(
      `window.vc.events.some(e => e.type === 'contextmenu' && e.target === 'canvas')`,
    ),
    true,
    'a real right-click reached the canvas',
  );
  assert.equal(
    await evaluate(
      `window.vc.events.filter(e => e.type === 'contextmenu' && e.target === 'canvas').every(e => e.prevented)`,
    ),
    true,
    'the browser context menu is prevented over the canvas',
  );
  assert.equal(
    await evaluate(
      `(() => { const dispatch = el => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return [dispatch(document.querySelector('${PREVIEW}')), dispatch(document.querySelector('.mti-settings')), dispatch(document.querySelector('.mti-topbar'))].join(); })()`,
    ),
    'false,true,true',
    'contextmenu is prevented on the canvas only',
  );
  assert.ok(
    (await evaluate(`${vcIdentity}`)) === true,
    'same canvas and context after right-drag',
  );

  // Reset view button restores the exact initial pose and pixels.
  await evaluate(
    `[...document.querySelectorAll('.mti-controls button')].find(b => b.textContent.trim() === 'Reset view').click()`,
  );
  assert.equal(
    await canvasImage(),
    freshImage,
    'Reset view button restores the fresh pixels',
  );
  assert.deepEqual(await snap(), freshView, 'button restores the exact pose');
  console.log('PASS right-drag pans; context menu prevented; button resets');

  // Shift+left-drag pans too.
  await drag({
    modifiers: modKeys.shift,
    from: at(rect, 0.5, 0.5),
    to: at(rect, 0.4, 0.45),
  });
  await settle();
  const shiftPan = await snap();
  console.log(`Shift+drag target ${JSON.stringify(shiftPan.target)}`);
  assert.ok(len(shiftPan.target) > 0.05, 'Shift+drag moves the target');
  assert.ok(shiftPan.target.x > 0 && shiftPan.target.y < 0);
  sameVec(offsetOf(shiftPan), offsetOf(freshView), 1e-6, 'Shift+drag no orbit');
  assert.notEqual(await canvasImage(), freshImage, 'Shift+drag changes pixels');
  await focusCanvas();
  await keyEvent('f');
  await settle(300);
  assert.equal(await canvasImage(), freshImage, 'F restores the fresh pixels');
  console.log('PASS Shift+drag pans; F resets');

  // Keyboard on the focused canvas: Shift+Arrows pan, Arrows still orbit.
  await keyEvent('ArrowRight', modKeys.shift);
  await keyEvent('ArrowUp', modKeys.shift);
  const keyPan = await snap();
  console.log(`Shift+Arrows target ${JSON.stringify(keyPan.target)}`);
  assert.ok(keyPan.target.x > 0.01 && keyPan.target.y > 0.01);
  sameVec(offsetOf(keyPan), offsetOf(freshView), 1e-6, 'Shift+Arrows no orbit');
  await keyEvent('ArrowLeft');
  const keyOrbit = await snap();
  assert.deepEqual(keyOrbit.target, keyPan.target, 'plain arrow keeps target');
  assert.ok(
    len(sub(offsetOf(keyOrbit), offsetOf(keyPan))) > 0.05 &&
      Math.abs(len(offsetOf(keyOrbit)) - d0) < 1e-6,
    'plain arrow orbits at constant distance',
  );
  await keyEvent('0');
  await settle(300);
  assert.equal(await canvasImage(), freshImage, '0 restores the fresh pixels');
  assert.deepEqual(await snap(), freshView, '0 restores the exact pose');
  console.log('PASS Shift+Arrows pan, Arrows orbit, 0 resets');

  // Keys we must not swallow, and keys that must do nothing, on the canvas.
  await evaluate('window.vc.events.length = 0');
  await keyEvent('Tab', 0, { code: 'Tab', windowsVirtualKeyCode: 9 });
  assert.notEqual(
    await evaluate(
      `document.activeElement === document.querySelector('${PREVIEW}')`,
    ),
    true,
    'Tab moves focus out of the canvas',
  );
  await focusCanvas();
  await keyEvent('Tab', modKeys.shift, {
    code: 'Tab',
    windowsVirtualKeyCode: 9,
  });
  assert.notEqual(
    await evaluate(
      `document.activeElement === document.querySelector('${PREVIEW}')`,
    ),
    true,
    'Shift+Tab moves focus out of the canvas',
  );
  await focusCanvas();
  await keyEvent('Escape');
  for (const [key, mods] of [
    ['f', modKeys.ctrl],
    ['0', modKeys.ctrl],
    ['+', modKeys.meta],
    ['ArrowLeft', modKeys.alt],
    ['ArrowRight', modKeys.ctrl | modKeys.shift],
  ])
    await keyEvent(key, mods);
  assert.deepEqual(
    await evaluate(
      `window.vc.events.filter(e => e.type === 'keydown').map(e => [e.key, e.prevented])`,
    ),
    [
      ['Tab', false],
      ['Tab', false],
      ['Escape', false],
      ['f', false],
      ['0', false],
      ['+', false],
      ['ArrowLeft', false],
      ['ArrowRight', false],
    ],
    'Tab, Shift+Tab, Escape and Ctrl/Alt/Meta combos are not swallowed',
  );
  assert.deepEqual(await snap(), freshView, 'unhandled keys leave the view');
  // Not on window: with focus elsewhere the same keys change nothing.
  await evaluate('document.activeElement.blur()');
  await keyEvent('ArrowLeft', modKeys.shift);
  await keyEvent('ArrowLeft');
  await keyEvent('+');
  await keyEvent('f');
  assert.deepEqual(
    await snap(),
    freshView,
    'keys outside the canvas do nothing',
  );
  console.log('PASS keyboard is canvas-only and never swallows Tab/combos');

  // Reset button is keyboard operable (Enter), like the zoom buttons.
  await focusCanvas();
  await keyEvent('ArrowLeft', modKeys.shift);
  await evaluate(
    `[...document.querySelectorAll('.mti-controls button')].find(b => b.textContent.trim() === 'Reset view').focus()`,
  );
  await keyEvent('Enter', 0, {
    code: 'Enter',
    text: '\r',
    windowsVirtualKeyCode: 13,
  });
  assert.deepEqual(await snap(), freshView, 'Enter on Reset view resets');

  // Zoom bounds with the wheel (zoom to cursor) stay inside the rig limits.
  const wheelAt = async (point, deltaY, times) => {
    await mouse('mouseMoved', point.x, point.y);
    for (let i = 0; i < times; i++) {
      await cdp('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: point.x,
        y: point.y,
        deltaX: 0,
        deltaY,
      });
      await delay(30);
    }
    await settle(200);
  };
  await wheelAt(at(rect, 0.65, 0.35), -120, 60);
  const zoomedIn = await snap();
  await wheelAt(at(rect, 0.35, 0.65), 120, 120);
  const zoomedOut = await snap();
  console.log(
    `wheel bounds: in ${len(offsetOf(zoomedIn)).toFixed(3)}, out ${len(offsetOf(zoomedOut)).toFixed(3)} (fresh ${d0.toFixed(3)})`,
  );
  assert.ok(len(offsetOf(zoomedIn)) >= 0.25 * d0 - 1e-6, 'min distance holds');
  assert.ok(len(offsetOf(zoomedOut)) <= 6 * d0 + 1e-6, 'max distance holds');
  assert.ok(
    len(zoomedIn.target) <= 3 * 0.8660254 + 1e-6,
    'target stays bounded',
  );
  assert.ok(
    len(zoomedOut.target) <= 3 * 0.8660254 + 1e-6,
    'target stays bounded',
  );
  await focusCanvas();
  await keyEvent('f');
  assert.deepEqual(await snap(), freshView, 'reset after extreme wheel zoom');
  console.log('PASS wheel zoom bounds hold and reset recovers');

  // Public visibility oracle: how many canvas pixels differ from the
  // background (the model is on screen when this is clearly nonzero).
  const modelPixels = () =>
    evaluate(`(async () => {
    const canvas = document.querySelector('${PREVIEW}');
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const w = canvas.width, h = canvas.height;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;
    let n = 0;
    for (let i = 4; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i+1] - d[1]) + Math.abs(d[i+2] - d[2]) + Math.abs(d[i+3] - d[3]) > 24) n++;
    return n;
  })()`);
  const freshPixels = await modelPixels();
  assert.ok(
    freshPixels > 2000,
    `model visible in the fresh view (${freshPixels})`,
  );
  // Pan clamp under extreme drags and key repeats.
  const limit = 3 * 0.8660254;
  for (let i = 0; i < 6; i++)
    await drag({
      modifiers: modKeys.shift,
      from: at(rect, 0.9, 0.9),
      to: at(rect, 0.05, 0.05),
      steps: 3,
    });
  await settle();
  const farPan = await snap();
  const farPanPixels = await modelPixels();
  for (let i = 0; i < 150; i++) await keyEvent('ArrowLeft', modKeys.shift);
  await settle();
  const farKeys = await snap();
  const farKeysPixels = await modelPixels();
  console.log(
    `extreme pan: |target| ${len(farPan.target).toFixed(3)} (drags), ${len(farKeys.target).toFixed(3)} (keys), limit <= ${limit.toFixed(3)}; model pixels ${farPanPixels} / ${farKeysPixels} (fresh ${freshPixels})`,
  );
  for (const n of [farPanPixels, farKeysPixels])
    assert.ok(n > 300, `the model stays visible at the pan bound (${n} px)`);
  for (const s of [farPan, farKeys]) {
    assert.ok(len(s.target) <= limit + 1e-6, 'target stays in the pan sphere');
    assert.ok(len(s.target) > 0.4, 'the drags really reached the bound');
    assert.ok(Math.abs(len(offsetOf(s)) - d0) < 1e-6, 'distance is kept');
  }
  await focusCanvas();
  await keyEvent('f');
  assert.deepEqual(await snap(), freshView, 'reset recovers from the bound');
  console.log('PASS pan clamp holds under extreme drags and key repeats');

  // Reset (button, F, 0, double-click) after orbit + pan + zoom, no recreation.
  const messUp = async () => {
    await drag({ from: at(rect, 0.5, 0.5), to: at(rect, 0.6, 0.45) });
    await drag({
      button: 'right',
      buttons: 2,
      from: at(rect, 0.5, 0.5),
      to: at(rect, 0.42, 0.58),
    });
    await wheelAt(at(rect, 0.6, 0.4), -120, 3);
    await settle();
  };
  const resets = {
    button: () =>
      evaluate(
        `[...document.querySelectorAll('.mti-controls button')].find(b => b.textContent.trim() === 'Reset view').click()`,
      ),
    F: async () => {
      await focusCanvas();
      await keyEvent('F');
    },
    0: async () => {
      await focusCanvas();
      await keyEvent('0');
    },
    'double-click': async () => {
      await mouse('mouseMoved', centre.x, centre.y);
      for (const clickCount of [1, 2]) {
        await mouse('mousePressed', centre.x, centre.y, {
          button: 'left',
          buttons: 1,
          clickCount,
        });
        await mouse('mouseReleased', centre.x, centre.y, {
          button: 'left',
          buttons: 0,
          clickCount,
        });
      }
    },
  };
  for (const [name, reset] of Object.entries(resets)) {
    await messUp();
    assert.notEqual(
      await canvasImage(),
      freshImage,
      `${name}: view was changed`,
    );
    await reset();
    await settle(200);
    assert.equal(await canvasImage(), freshImage, `${name}: pixels == fresh`);
    assert.deepEqual(await snap(), freshView, `${name}: exact pose`);
    assert.equal(
      await evaluate(vcIdentity),
      true,
      `${name}: same canvas/context`,
    );
    console.log(`PASS reset via ${name} restores fresh pixels and exact pose`);
  }

  // Damping: measurable post-release motion that settles in ~1 s; none under
  // prefers-reduced-motion; reset kills pending inertia.
  const dragPan = async () => {
    await drag({
      button: 'right',
      buttons: 2,
      from: at(rect, 0.5, 0.5),
      to: at(rect, 0.7, 0.6),
      steps: 6,
    });
  };
  const trace = async (ms) => {
    const out = [];
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      out.push([Date.now() - t0, (await snap()).target]);
      await delay(25);
    }
    return out;
  };
  await dragPan();
  const t0 = Date.now();
  const damped = await trace(2500);
  const finalTarget = damped.at(-1)[1];
  const total = len(finalTarget);
  const early = damped[0][1];
  const remaining = len(sub(finalTarget, early));
  const settled = damped.find(
    ([, t]) => len(sub(finalTarget, t)) < 0.01 * total,
  );
  console.log(
    `damping on: |target| ${total.toFixed(4)}, motion after release ${remaining.toFixed(4)} (${((remaining / total) * 100).toFixed(0)}%), within 1% after ${settled[0]} ms (trace started ${damped[0][0]} ms after drag, ${Date.now() - t0} ms trace)`,
  );
  assert.ok(remaining > 0.05 * total, 'measurable inertia after release');
  assert.ok(settled[0] < 1000, `settles within ~1 s (${settled[0]} ms)`);
  await focusCanvas();
  await keyEvent('f');
  await dragPan();
  await keyEvent('f'); // reset while inertia is pending
  const killed = await trace(1200);
  for (const [, t] of killed)
    sameVec(t, { x: 0, y: 0, z: 0 }, 0, 'no inertia overshoot after reset');
  assert.deepEqual(
    await snap(),
    freshView,
    'reset with pending damping is exact',
  );
  console.log('PASS damping settles and reset kills pending inertia');

  await overridePrefersReduced('reduce');
  await delay(300);
  await dragPan();
  await delay(150);
  const reducedA = await snap();
  await delay(1200);
  const reducedB = await snap();
  console.log(
    `reduced motion: |target| ${len(reducedA.target).toFixed(4)}, drift after release ${len(sub(reducedB.target, reducedA.target)).toExponential(2)}`,
  );
  assert.ok(len(reducedA.target) > 0.05, 'the drag still pans');
  sameVec(
    reducedA.target,
    reducedB.target,
    1e-9,
    'no inertia under reduced motion',
  );
  await focusCanvas();
  await keyEvent('f');
  await overridePrefersReduced('no-preference');
  await delay(300);
  await dragPan();
  await delay(150);
  const backA = await snap();
  await delay(1200);
  assert.ok(
    len(sub((await snap()).target, backA.target)) > 0.01,
    'inertia returns when reduced motion is cleared',
  );
  await focusCanvas();
  await keyEvent('f');
  console.log(
    'PASS no damping under prefers-reduced-motion, back when cleared',
  );

  // Reset while the turntable runs: pose exact, same canvas, angle untouched.
  await setNum('Total Frames', '4');
  await setNum('FPS', '1');
  await setAuto(true);
  await delay(400);
  const states = new Set();
  for (const [, h] of await sample(4600)) states.add(h);
  console.log(`turntable states at the fresh view: ${states.size}`);
  assert.equal(states.size, 4, 'four turntable states at the fresh view');
  // Angle unchanged: change view right after a frame flip and reset by key;
  // the pixels must be exactly the pre-interaction state.
  const flipped = async () => {
    let previous = await evaluate('window.tt.hash()');
    for (let i = 0; i < 400; i++) {
      await delay(10);
      const h = await evaluate('window.tt.hash()');
      if (h !== previous) return h;
    }
    throw new Error('turntable did not advance');
  };
  await focusCanvas();
  const beforeKeys = await flipped();
  await keyEvent('ArrowLeft', modKeys.shift);
  await keyEvent('ArrowDown');
  assert.notEqual(await settledHash(), beforeKeys, 'view moved');
  await keyEvent('f');
  assert.equal(
    await settledHash(),
    beforeKeys,
    'reset keeps the turntable angle (pixels equal the pre-interaction frame)',
  );
  // Reset by button while spinning (no pause from the pointer): pose exact.
  await delay(1700);
  await drag({
    button: 'right',
    buttons: 2,
    from: at(rect, 0.5, 0.5),
    to: at(rect, 0.58, 0.52),
  });
  await evaluate(
    `[...document.querySelectorAll('.mti-controls button')].find(b => b.textContent.trim() === 'Reset view').click()`,
  );
  assert.deepEqual(
    await snap(),
    freshView,
    'button reset exact while spinning',
  );
  const afterButton = await sample(3000);
  assert.ok(
    distinct(afterButton).every((h) => states.has(h)),
    'every state after the reset is one of the fresh-view turntable states',
  );
  assert.ok(distinct(afterButton).length > 1, 'the turntable keeps spinning');
  assert.equal(await evaluate(vcIdentity), true, 'same canvas/context');
  await setAuto(false);
  await delay(300);
  assert.equal(await settledHash(), states.values().next().value, 'angle 0');
  console.log('PASS reset leaves the turntable angle and canvas untouched');

  // Zoom anchoring on a flat, camera-facing model: the wheel keeps the point
  // under the cursor, the buttons and +/- keys keep the centre.
  await upload(flatZip);
  await wait(readyTag, 'flat preview ready');
  await delay(300);
  const silhouette = () => `(async () => {
    const canvas = document.querySelector('${PREVIEW}');
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const w = canvas.width, h = canvas.height;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;
    const bg = [d[0], d[1], d[2], d[3]];
    let l = w, r = -1, t = h, b = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (Math.abs(d[i] - bg[0]) + Math.abs(d[i+1] - bg[1]) + Math.abs(d[i+2] - bg[2]) + Math.abs(d[i+3] - bg[3]) > 24) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
    }
    return { l, r: r + 1, t, b: b + 1, w, h };
  })()`;
  const fixedPoint = (a, b) => {
    const kx = (b.r - b.l) / (a.r - a.l);
    const ky = (b.b - b.t) / (a.b - a.t);
    return {
      k: (kx + ky) / 2,
      x: ((b.l - kx * a.l) / (1 - kx) + (b.r - kx * a.r) / (1 - kx)) / 2,
      y: ((b.t - ky * a.t) / (1 - ky) + (b.b - ky * a.b) / (1 - ky)) / 2,
    };
  };
  const rect2 = await canvasRect();
  const base = await evaluate(silhouette());
  console.log(`flat silhouette ${JSON.stringify(base)}`);
  assert.ok(
    base.r - base.l > 100 && base.b - base.t > 50,
    'flat model visible',
  );
  for (const [fx, fy] of [
    [0.7, 0.3],
    [0.3, 0.7],
  ]) {
    await focusCanvas();
    await keyEvent('f');
    await settle(200);
    const before = await evaluate(silhouette());
    const p = at(rect2, fx, fy);
    // Six notches (~1.3x): the fixed point is estimated from silhouette edges,
    // whose error is amplified by 1 / (1 - scale), so a larger scale is steadier.
    await wheelAt(p, -100, 6);
    const after = await evaluate(silhouette());
    const fp = fixedPoint(before, after);
    const err = Math.hypot(fp.x - (p.x - rect2.x), fp.y - (p.y - rect2.y));
    console.log(
      `wheel at (${(p.x - rect2.x).toFixed(0)}, ${(p.y - rect2.y).toFixed(0)}): scale ${fp.k.toFixed(3)}, fixed point (${fp.x.toFixed(1)}, ${fp.y.toFixed(1)}), error ${err.toFixed(2)} px`,
    );
    assert.ok(fp.k > 1.2, 'wheel zooms in');
    assert.ok(
      err < 5,
      `zoom to cursor keeps the point under the cursor (${err} px)`,
    );
  }
  await focusCanvas();
  await keyEvent('f');
  // Pan first so the target is away from the origin, then +/- and buttons.
  await keyEvent('ArrowRight', modKeys.shift);
  await keyEvent('ArrowRight', modKeys.shift);
  await keyEvent('ArrowUp', modKeys.shift);
  await settle(200);
  const centreOf = { x: rect2.w / 2, y: rect2.h / 2 };
  const zoomActions = {
    '+ key': () => keyEvent('+'),
    '= key': () => keyEvent('='),
    '- key': () => keyEvent('-'),
    'Zoom in button': () =>
      evaluate(
        `document.querySelector('button[aria-label="Zoom in"]').click()`,
      ),
    'Zoom out button': () =>
      evaluate(
        `document.querySelector('button[aria-label="Zoom out"]').click()`,
      ),
  };
  for (const [name, action] of Object.entries(zoomActions)) {
    const targetBefore = (await snap()).target;
    const before = await evaluate(silhouette());
    await action();
    await settle(100);
    const after = await evaluate(silhouette());
    const fp = fixedPoint(before, after);
    const err = Math.hypot(fp.x - centreOf.x, fp.y - centreOf.y);
    console.log(
      `${name}: scale ${fp.k.toFixed(3)}, fixed point (${fp.x.toFixed(1)}, ${fp.y.toFixed(1)}), distance from centre ${err.toFixed(2)} px`,
    );
    assert.ok(Math.abs(fp.k - 1) > 0.05, `${name} zooms`);
    // Edge-based estimate: ~1 px edge noise is amplified ~4x at scale 1.25;
    // the exact proof is the unchanged target checked below.
    assert.ok(err < 5, `${name} keeps the centre fixed (${err} px)`);
    sameVec((await snap()).target, targetBefore, 1e-9, `${name}: target kept`);
  }
  console.log(
    'PASS wheel zooms to the cursor; +/-, = and buttons stay centred',
  );

  // Middle-drag and two-finger pinch zoom stay centred (wheel-only cursor zoom).
  await focusCanvas();
  await keyEvent('f');
  await keyEvent('ArrowRight', modKeys.shift);
  await keyEvent('ArrowUp', modKeys.shift);
  await settle(200);
  const beforeMiddle = await snap();
  const dist = (v) => len(offsetOf(v));
  await drag({
    button: 'middle',
    buttons: 4,
    from: at(rect2, 0.75, 0.25),
    to: at(rect2, 0.75, 0.6),
    steps: 10,
  });
  await settle(300);
  const afterMiddle = await snap();
  console.log(
    `middle-drag: distance ${dist(beforeMiddle).toFixed(4)} -> ${dist(afterMiddle).toFixed(4)}, target shift ${len(sub(afterMiddle.target, beforeMiddle.target)).toExponential(2)}`,
  );
  assert.ok(
    Math.abs(dist(afterMiddle) - dist(beforeMiddle)) > 0.02,
    'middle-drag zooms',
  );
  sameVec(
    afterMiddle.target,
    beforeMiddle.target,
    1e-9,
    'middle-drag zoom stays centred',
  );
  await cdp('Emulation.setTouchEmulationEnabled', {
    enabled: true,
    maxTouchPoints: 2,
  });
  await focusCanvas();
  await keyEvent('f');
  await keyEvent('ArrowRight', modKeys.shift);
  await settle(200);
  const beforePinch = await snap();
  const touch = (type, spread) =>
    cdp('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        type === 'touchEnd'
          ? []
          : [
              {
                id: 1,
                x: at(rect2, 0.75, 0.25).x - spread,
                y: at(rect2, 0.75, 0.25).y,
              },
              {
                id: 2,
                x: at(rect2, 0.75, 0.25).x + spread,
                y: at(rect2, 0.75, 0.25).y,
              },
            ],
    });
  await touch('touchStart', 30);
  for (let spread = 40; spread <= 120; spread += 10) {
    await touch('touchMove', spread);
    await delay(30);
  }
  await touch('touchEnd', 0);
  await settle(300);
  const afterPinch = await snap();
  console.log(
    `pinch: distance ${dist(beforePinch).toFixed(4)} -> ${dist(afterPinch).toFixed(4)}, target shift ${len(sub(afterPinch.target, beforePinch.target)).toExponential(2)}`,
  );
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
  assert.ok(dist(afterPinch) < dist(beforePinch) - 0.02, 'pinch zooms in');
  // OrbitControls' two-finger gesture also pans by a stale-pointer jitter
  // (~4e-3 here). Zooming to the pinch point (0.25 of the width off-centre)
  // would move the target by ~0.2, so 0.02 separates the two cases.
  sameVec(
    afterPinch.target,
    beforePinch.target,
    0.02,
    'pinch zoom stays centred',
  );
  console.log(
    'PASS middle-drag and pinch zoom stay centred (cursor zoom is wheel only)',
  );

  // Reset after a Default Size edit equals a fresh preview at that size.
  await upload(armsZip);
  await wait(readyTag, 'arms preview ready for Default Size');
  await setNum('Default Size', '2');
  await focusCanvas();
  await drag({ from: at(rect, 0.5, 0.5), to: at(rect, 0.58, 0.46) });
  await drag({
    modifiers: modKeys.shift,
    from: at(rect, 0.5, 0.5),
    to: at(rect, 0.46, 0.54),
  });
  await keyEvent('+');
  await keyEvent('f');
  await settle(300);
  const resetAtTwo = await canvasImage();
  const resetViewAtTwo = await snap();
  await upload(armsZip);
  await wait(readyTag, 'fresh arms preview at Default Size 2');
  await settle(300);
  assert.equal(
    await canvasImage(),
    resetAtTwo,
    'reset after a Default Size edit equals a fresh preview at that size',
  );
  assert.deepEqual(
    await snap(),
    resetViewAtTwo,
    'same pose as a fresh preview',
  );
  await setNum('Default Size', '1');
  console.log('PASS reset after a Default Size edit matches a fresh preview');

  // Visibility bound with a nonzero Model Position, Default Size and zoom:
  // extreme drags, key repeats and wheel zoom never lose the model.
  // Size 0.6 keeps the fitted camera outside the model so the background
  // pixel (0, 0) is a valid reference.
  await setNum('Default Size', '0.6');
  await setNum('Position X', '0.6');
  await setNum('Position Y', '-0.4');
  await focusCanvas();
  await keyEvent('f');
  await settle(300);
  const offsetFresh = await modelPixels();
  assert.ok(
    offsetFresh > 2000,
    `offset model visible when fitted (${offsetFresh})`,
  );
  const corners = [
    [0.95, 0.95, 0.05, 0.05],
    [0.05, 0.95, 0.95, 0.05],
    [0.05, 0.05, 0.95, 0.95],
    [0.95, 0.05, 0.05, 0.95],
  ];
  const bounded = {};
  for (const [label, notches, delta] of [
    ['fitted zoom', 0, 0],
    ['zoomed in', 60, -120],
    ['zoomed out', 80, 120],
  ]) {
    await focusCanvas();
    await keyEvent('f');
    if (notches) await wheelAt(at(rect, 0.8, 0.2), delta, notches);
    const lows = [];
    for (const [x0, y0, x1, y1] of corners) {
      for (let i = 0; i < 4; i++)
        await drag({
          modifiers: modKeys.shift,
          from: at(rect, x0, y0),
          to: at(rect, x1, y1),
          steps: 3,
        });
      for (let i = 0; i < 25; i++)
        await keyEvent(i % 2 ? 'ArrowUp' : 'ArrowLeft', modKeys.shift);
      await settle(400);
      lows.push(await modelPixels());
    }
    bounded[label] = Math.min(...lows);
    console.log(
      `${label}: model pixels after extreme drags to each corner ${JSON.stringify(lows)}; target ${JSON.stringify((await snap()).target)}`,
    );
    assert.ok(
      bounded[label] > 300,
      `${label}: the model stays on screen after extreme pans (${bounded[label]} px)`,
    );
  }
  // A wheel zoom at a corner while panned to the limit cannot lose it either.
  await focusCanvas();
  await keyEvent('f');
  for (let i = 0; i < 4; i++)
    await drag({
      modifiers: modKeys.shift,
      from: at(rect, 0.9, 0.9),
      to: at(rect, 0.05, 0.05),
      steps: 3,
    });
  await wheelAt(at(rect, 0.95, 0.95), -120, 40);
  const cornerZoom = await modelPixels();
  console.log(
    `wheel zoom into a corner at the pan limit: ${cornerZoom} model pixels`,
  );
  assert.ok(cornerZoom > 300, 'wheel zoom at the pan limit keeps the model');
  await focusCanvas();
  await keyEvent('f');
  assert.equal(
    await modelPixels(),
    offsetFresh,
    'reset recovers the fitted view',
  );
  await setNum('Position X', '0');
  await setNum('Position Y', '0');
  await setNum('Default Size', '1');
  console.log(
    'PASS the model stays visible with Model Position, Default Size and zoom',
  );

  // Generate after panning: the output follows the panned preview.
  // Later uploads replaced the canvas; identity is tracked from this preview.
  await evaluate(
    `(() => { const canvas = document.querySelector('${PREVIEW}'); window.__vcCanvas = canvas; window.__vcGl = canvas.getContext('webgl2') ?? canvas.getContext('webgl'); })()`,
  );
  if (!(await evaluate(`${transparentBox}.checked`)))
    await evaluate(`${transparentBox}.click()`);
  await settle(300);
  await focusCanvas();
  await keyEvent('f');
  await drag({
    modifiers: modKeys.shift,
    from: at(rect, 0.5, 0.5),
    to: at(rect, 0.56, 0.47),
  });
  await keyEvent('ArrowLeft');
  await settle();
  const pannedView = await snap();
  assert.ok(len(pannedView.target) > 0.02, 'preview is panned before Generate');
  await evaluate(`window.snapshot = ${captureExpr}`);
  await evaluate("document.querySelector('.mti-button--primary').click()");
  await wait(
    `!!document.querySelector('a[download$=".png"]')`,
    'generation after pan',
    120000,
  );
  const panned = await evaluate(compareExpr);
  assertTransfer('after pan', panned);
  assert.equal(
    await evaluate(vcIdentity),
    true,
    'same canvas/context after Generate',
  );
  // The same output compared with the reset (unpanned) preview must differ.
  await focusCanvas();
  await keyEvent('f');
  await settle(300);
  await evaluate(`window.snapshot = ${captureExpr}`);
  const unpanned = await evaluate(compareExpr);
  console.log(
    `panned vs PNG: IoU ${panned.iou.toFixed(3)} (target ${JSON.stringify(pannedView.target)}); reset preview vs same PNG: IoU ${unpanned.iou.toFixed(3)}`,
  );
  assert.ok(
    unpanned.iou < panned.iou - 0.02,
    'the PNG follows the panned view, not the initial one',
  );
  console.log(
    'PASS Generate after pan matches the panned preview; PNG == GIF frame 0',
  );
  await evaluate(`localStorage.removeItem('appConfig')`);
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  // Use a separate document with no pre-existing React root. The real App is
  // mounted once here and explicitly unmounted for lifecycle assertions.
  const mountFixture = async () => {
    await cdp('Page.navigate', {
      url: `http://127.0.0.1:${address.port}/smoke-fixture`,
    });
    await wait("!!document.querySelector('#fixture')", 'fixture page');
    await evaluate(`(async () => {
    const {mount} = await import('/@id/virtual:smoke-fixture');
    window.fixtureRoot = mount(document.querySelector('#fixture'));
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    const fetchReal = window.fetch.bind(window);
    window.trace = {created: [], revoked: [], pending: [], hold: false, images: [], previewDisposed: false};
    window.fetchReal = fetchReal;
    const imageSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...imageSrc,
      set(url) {
        this.addEventListener('load', () => window.trace.images.push({url, loaded: true}), {once: true});
        this.addEventListener('error', () => window.trace.images.push({url, loaded: false}), {once: true});
        imageSrc.set.call(this, url);
      }
    });
    URL.createObjectURL = blob => { const url = create(blob); window.trace.created.push({url, type: blob.type}); return url; };
    URL.revokeObjectURL = url => { window.trace.revoked.push(url); revoke(url); };
    window.fetch = async (...args) => {
      const response = await fetchReal(...args);
      if (window.trace.hold && (args[0] instanceof Request ? args[0].url : String(args[0])).startsWith('blob:')) {
        await new Promise(resolve => window.trace.pending.push(resolve));
      }
      return response;
    };
  })()`);
    await wait("!!document.querySelector('#model-zip')", 'isolated fixture');
  };
  await mountFixture();
  await evaluate('window.trace.hold = true');
  await upload(valid);
  await wait('window.trace.pending.length === 1', 'preview load held');
  const firstUrl = await evaluate('window.trace.created[0].url');
  await upload(valid);
  await wait('window.trace.pending.length === 2', 'replacement preview held');
  assert.equal(
    await evaluate(
      `window.trace.revoked.includes(${JSON.stringify(firstUrl)})`,
    ),
    false,
    'replacement retains loading preview URL',
  );
  await evaluate('window.trace.pending.shift()()');
  await wait(
    `window.trace.revoked.includes(${JSON.stringify(firstUrl)})`,
    'old preview URL revoked after load',
  );
  await check(
    'replacement suppresses stale preview',
    "!document.querySelector('.mti-results') && !document.querySelector('[role=alert]') && !document.querySelector('.mti-view-head .mti-tag').textContent.includes('ready')",
  );
  await evaluate('window.trace.hold = false; window.trace.pending.shift()()');
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'replacement preview ready',
  );
  await evaluate(
    'window.trace.hold = true; document.querySelector(".mti-button--primary").click()',
  );
  await wait(
    'window.trace.pending.length === 1 && document.querySelector("#model-zip").disabled',
    'render load held',
  );
  const packageUrl = await evaluate('window.trace.created.at(-1).url');
  await evaluate('window.fixtureRoot.unmount()');
  assert.equal(
    await evaluate(
      `window.trace.revoked.includes(${JSON.stringify(packageUrl)})`,
    ),
    false,
    'unmount retains active render URL',
  );
  await evaluate('window.trace.hold = false; window.trace.pending.shift()()');
  await wait(
    `window.trace.revoked.includes(${JSON.stringify(packageUrl)})`,
    'render settlement and package revocation',
    120000,
  );
  await check(
    'active unmount suppresses stale outputs',
    "!document.querySelector('.mti-results') && !document.querySelector('[download]') && !window.trace.created.some(entry => entry.type === 'image/gif' || entry.type === 'image/png')",
  );
  console.log(
    'PASS replacement and unmount retain package URLs until consumers settle',
  );

  // A pending textured preview cannot start a render; after readiness, an
  // independently held render still retains the package through unmount.
  await mountFixture();
  await evaluate('window.trace.hold = true');
  await upload(textured);
  await wait(
    'window.trace.pending.length === 1 && window.trace.created.length === 3',
    'textured preview MTL held',
  );
  await evaluate('window.trace.pending.shift()()');
  await wait(
    'window.trace.pending.length === 1 && window.trace.images.some(image => image.loaded)',
    'textured preview OBJ held and texture loaded',
  );
  await check(
    'texture loaded from package URL',
    "window.trace.images.some(image => image.loaded && window.trace.created.some(entry => entry.type === 'image/png' && entry.url === image.url))",
  );
  await check(
    'textured pending preview blocks generation',
    `document.querySelector('.mti-button--primary').disabled && !document.querySelector('canvas[aria-label="Model render"]')`,
  );
  await evaluate('window.trace.hold = false; window.trace.pending.shift()()');
  await wait(
    `document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')`,
    'textured preview ready',
  );
  await evaluate(
    `window.trace.hold = true; document.querySelector('.mti-button--primary').click()`,
  );
  await wait(
    'window.trace.pending.length === 1 && document.querySelector("#model-zip").disabled',
    'textured render held',
  );
  await evaluate('window.fixtureRoot.unmount()');
  const allUrlsUsable = `Promise.all(window.trace.created.map(async entry => { try { return (await window.fetchReal(entry.url)).ok; } catch { return false; } })).then(values => values.length === 3 && values.every(Boolean) && window.trace.revoked.length === 0)`;
  await check('all package URLs usable with render unsettled', allUrlsUsable);
  await evaluate('window.trace.hold = false; window.trace.pending.shift()()');
  await wait(
    'window.trace.created.every(entry => window.trace.revoked.includes(entry.url))',
    'all textured package URLs revoked after render settles',
    120000,
  );
  await check(
    'textured unmount suppresses stale output',
    "!document.querySelector('.mti-results') && !document.querySelector('[download]') && window.trace.created.length === 3 && window.trace.revoked.length === 3",
  );
  await check(
    'revoked textured package URLs are no longer usable',
    `Promise.all(window.trace.created.map(async entry => { try { await window.fetchReal(entry.url); return false; } catch { return true; } })).then(values => values.every(Boolean))`,
  );

  // Preview lifecycle: camera edits while the preview load is pending and
  // after it is ready must rebuild the preview without losing the WebGL
  // context of the canvas it renders into.
  await mountFixture();
  await evaluate(`(() => {
    window.previewErrors = [];
    const original = console.error.bind(console);
    console.error = (...args) => { window.previewErrors.push(args.map(String).join(' ')); original(...args); };
    window.addEventListener('error', event => window.previewErrors.push(String(event.message)));
    window.editCamera = value => {
      const camera = [...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes('Camera'));
      camera.open = true;
      const input = camera.querySelectorAll('input[type=number]')[0];
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value + 30));
      input.dispatchEvent(new Event('input', {bubbles: true}));
    };
  })()`);
  const previewHealthy = `(() => { const canvas = document.querySelector('canvas[aria-label="Interactive model preview"]'); const gl = canvas?.getContext('webgl2'); return !!gl && !gl.isContextLost() && !window.previewErrors.some(message => /WebGLRenderer|precision|context/i.test(message)) && !document.querySelector('[role=alert]') && document.querySelector('.mti-view-head .mti-tag').textContent.includes('ready'); })()`;
  await evaluate('window.trace.hold = true');
  await upload(valid);
  await wait('window.trace.pending.length >= 1', 'preview load held');
  await evaluate(
    `window.pendingCanvas = document.querySelector('canvas[aria-label="Interactive model preview"]'); window.pendingGL = window.pendingCanvas.getContext('webgl2')`,
  );
  await evaluate('window.editCamera(11)');
  await delay(300);
  await evaluate('window.editCamera(12)');
  await delay(300);
  await check(
    'pending edits preserve canvas and context without reimport',
    `document.querySelector('canvas[aria-label="Interactive model preview"]') === window.pendingCanvas && window.pendingCanvas.getContext('webgl2') === window.pendingGL && !window.pendingGL.isContextLost() && window.trace.created.length === 1 && window.trace.pending.length === 1 && window.trace.revoked.length === 0`,
  );
  await evaluate(
    'window.trace.hold = false; while (window.trace.pending.length) window.trace.pending.shift()()',
  );
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'preview ready after edits during load',
  );
  await delay(500);
  await check(
    `camera edits while preview load pending; state: ${await evaluate(`JSON.stringify({errors: window.previewErrors, alert: document.querySelector('[role=alert]')?.innerText, tag: document.querySelector('.mti-view-head .mti-tag')?.textContent, lost: document.querySelector('canvas[aria-label=\\"Interactive model preview\\"]')?.getContext('webgl2')?.isContextLost()})`)}`,
    previewHealthy,
  );
  await check(
    'pending edits retain original canvas after ready',
    `document.querySelector('canvas[aria-label="Interactive model preview"]') === window.pendingCanvas && window.pendingCanvas.getContext('webgl2') === window.pendingGL && window.trace.created.length === 1`,
  );
  await evaluate(`(() => {
    window.previewPixels = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.pendingCanvas.toDataURL()))));
    window.setPreviewNumber = (section, label, value) => {
      const detail = [...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes(section));
      detail.open = true;
      const input = [...detail.querySelectorAll('input[type=number]')].find(i => [...i.labels].some(l => l.textContent.trim() === label));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    };
  })()`);
  await evaluate(`window.pendingCanvas.focus()`);
  await press('ArrowLeft');
  await press('+');
  const posePixels = await evaluate('window.previewPixels()');
  for (const [section, label, value] of [
    ['Lighting', 'Intensity', 0],
    ['Camera', 'FOV', 80],
    ['Model', 'Default Size', 2],
    ['Model', 'Position X', 0.3],
  ]) {
    const before = await evaluate('window.previewPixels()');
    await evaluate(
      `window.setPreviewNumber(${JSON.stringify(section)}, ${JSON.stringify(label)}, ${value})`,
    );
    await delay(300);
    assert.notEqual(
      await evaluate('window.previewPixels()'),
      before,
      `${section} ${label} changes preview pixels`,
    );
    await check(
      `${section} ${label} preserves live canvas`,
      `document.querySelector('canvas[aria-label="Interactive model preview"]') === window.pendingCanvas && window.pendingCanvas.getContext('webgl2') === window.pendingGL && !window.pendingGL.isContextLost() && window.trace.created.length === 1 && window.trace.revoked.length === 0`,
    );
  }
  await evaluate(
    `window.setPreviewNumber('Lighting', 'Intensity', 1); window.setPreviewNumber('Camera', 'FOV', 42); window.setPreviewNumber('Model', 'Default Size', 1); window.setPreviewNumber('Model', 'Position X', 0)`,
  );
  await delay(400);
  assert.equal(
    await evaluate('window.previewPixels()'),
    posePixels,
    'restoring settings preserves orbit and zoom pixels',
  );
  console.log('PASS restoring settings preserves orbit and zoom pixels');
  await evaluate('window.editCamera(13)');
  await delay(1000);
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'preview ready after edit',
  );
  await evaluate('window.editCamera(14)');
  await delay(1000);
  await check(
    `camera edits after preview ready; state: ${await evaluate(`JSON.stringify({errors: window.previewErrors, alert: document.querySelector('[role=alert]')?.innerText, tag: document.querySelector('.mti-view-head .mti-tag')?.textContent, lost: document.querySelector('canvas[aria-label=\\"Interactive model preview\\"]')?.getContext('webgl2')?.isContextLost()})`)}`,
    previewHealthy,
  );
  await check(
    'edited preview was not left with stale error or results',
    "!document.querySelector('.mti-results') && !document.querySelector('[role=alert]')",
  );
  // Focus: a focused preview keeps focus across the config remount, while an
  // edited settings field keeps the focus it already had.
  await evaluate(
    `document.querySelector('canvas[aria-label="Interactive model preview"]').focus()`,
  );
  await check(
    'preview canvas focused before edit',
    `document.activeElement === document.querySelector('canvas[aria-label="Interactive model preview"]')`,
  );
  await evaluate('window.editCamera(15)');
  await delay(1000);
  await check(
    'preview keeps focus across config remount',
    `document.activeElement === document.querySelector('canvas[aria-label="Interactive model preview"]') && ${previewHealthy}`,
  );
  await evaluate(
    `window.editedField = [...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes('Camera')).querySelectorAll('input[type=number]')[0]; window.editedField.focus(); window.editCamera(16)`,
  );
  await delay(1000);
  await check(
    'edited field keeps focus, preview does not steal it',
    `document.activeElement === window.editedField`,
  );
  await check(
    'no renderer errors before injected render failure',
    '!window.previewErrors.some(message => /WebGLRenderer|precision/i.test(message))',
  );
  // A renderer failure in the separate render path must not be labelled as a
  // preview failure.
  await evaluate(`(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    window.restoreGetContext = () => { HTMLCanvasElement.prototype.getContext = getContext; };
    HTMLCanvasElement.prototype.getContext = function (...args) {
      return this.getAttribute('aria-label') === 'Model render' ? null : getContext.apply(this, args);
    };
    document.querySelector('.mti-button--primary').click();
  })()`);
  await wait(
    "!!document.querySelector('[role=alert]')",
    'render renderer failure alert',
    60000,
  );
  await evaluate('window.restoreGetContext(); window.previewErrors.length = 0');
  await check(
    'render renderer failure is labelled as generation, not preview or ZIP',
    `(() => { const alert = document.querySelector('[role=alert]'); return alert.querySelector('h2').textContent === 'Unable to generate files' && !/preview/i.test(alert.textContent.replace('Unable to generate files', '')) && document.querySelector('.mti-view-head .mti-tag').textContent === 'Generation failed'; })()`,
  );
  await check(
    'preview survives a render renderer failure',
    `(() => { const gl = document.querySelector('canvas[aria-label="Interactive model preview"]').getContext('webgl2'); return !!gl && !gl.isContextLost(); })()`,
  );
  await evaluate('window.fixtureRoot.unmount()');
  await check(
    'preview unmount after edits raises no renderer error',
    '!window.previewErrors.some(message => /WebGLRenderer|precision/i.test(message))',
  );

  // Burst of config edits while the preview load is held: every superseded
  // renderer must release its WebGL context once its load settles, package
  // URLs must stay usable until then, and none may be revoked early.
  await mountFixture();
  await evaluate(`(() => {
    window.glCanvases = [];
    window.glEvents = [];
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      const gl = getContext.call(this, type, ...args);
      if (gl && /webgl/.test(type) && !window.glCanvases.includes(this)) {
        window.glCanvases.push(this);
        this.addEventListener('webglcontextlost', () => window.glEvents.push('lost:' + window.glCanvases.indexOf(this) + ':' + this.isConnected));
        this.addEventListener('webglcontextrestored', () => window.glEvents.push('restored:' + window.glCanvases.indexOf(this) + ':' + this.isConnected));
      }
      return gl;
    };
    window.editCamera = value => {
      const camera = [...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes('Camera'));
      camera.open = true;
      const input = camera.querySelectorAll('input[type=number]')[0];
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value + 30));
      input.dispatchEvent(new Event('input', {bubbles: true}));
    };
    window.liveContexts = () => window.glCanvases.filter(canvas => {
      const gl = canvas.getContext('webgl2');
      return !!gl && !gl.isContextLost();
    }).length;
    window.liveDetached = () => window.glCanvases.filter(canvas => {
      if (canvas.isConnected) return false;
      const gl = canvas.getContext('webgl2');
      return !!gl && !gl.isContextLost();
    }).length;
  })()`);
  await evaluate('window.trace.hold = true');
  await upload(valid);
  await wait('window.trace.pending.length >= 1', 'burst preview load held');
  let peakContexts = 0;
  for (let i = 0; i < 25; i++) {
    await evaluate(`window.editCamera(${20 + i})`);
    await delay(40);
    peakContexts = Math.max(
      peakContexts,
      await evaluate('window.liveContexts()'),
    );
  }
  assert.ok(
    peakContexts === 1,
    `config edits must retain one WebGL context (peak ${peakContexts})`,
  );
  assert.equal(
    await evaluate('window.trace.revoked.length'),
    0,
    'no package URL revoked while loads are held',
  );
  await check(
    'package URLs usable while superseded loads are held',
    `Promise.all(window.trace.created.map(async entry => { try { return (await window.fetchReal(entry.url)).ok; } catch { return false; } })).then(values => values.length > 0 && values.every(Boolean))`,
  );
  await evaluate(
    'window.trace.hold = false; while (window.trace.pending.length) window.trace.pending.shift()()',
  );
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'preview ready after edit burst',
  );
  await delay(2000);
  const burst = await evaluate(
    `JSON.stringify({canvases: window.glCanvases.length, liveDetached: window.liveDetached(), events: window.glEvents.filter(e => e.startsWith('restored')), lostBeforeDispose: window.glEvents.filter(e => e.startsWith('lost') && e.endsWith('true')).length, alert: document.querySelector('[role=alert]')?.innerText ?? null, revoked: window.trace.revoked.length})`,
  );
  console.log(`burst state ${burst}`);
  assert.equal(
    JSON.parse(burst).canvases,
    1,
    `config edits retain one canvas: ${burst}`,
  );
  assert.equal(
    JSON.parse(burst).liveDetached,
    0,
    `superseded canvases keep live WebGL contexts: ${burst}`,
  );
  assert.equal(JSON.parse(burst).alert, null, `no alert: ${burst}`);
  assert.equal(
    JSON.parse(burst).revoked,
    0,
    `package retained while preview is active: ${burst}`,
  );
  await evaluate('window.fixtureRoot.unmount()');
  await wait(
    'window.trace.created.every(entry => window.trace.revoked.includes(entry.url))',
    'package URLs revoked after unmount',
  );
  await wait(
    'window.liveDetached() === 0',
    'all contexts released after unmount',
  );
  console.log(
    'PASS edit burst releases superseded renderers and keeps URLs until settled',
  );
} finally {
  socket?.close();
  if (browser) {
    browser.kill('SIGTERM');
    await new Promise((resolve) => {
      if (browser.exitCode !== null) resolve();
      else browser.once('exit', resolve);
    });
  }
  await server?.close();
  await rm(temp, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
}
